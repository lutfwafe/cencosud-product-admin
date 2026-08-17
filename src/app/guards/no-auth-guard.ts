import { Injectable, inject } from '@angular/core';
import { ActivatedRouteSnapshot, CanActivate, RouterStateSnapshot, UrlTree } from '@angular/router';
import { Observable } from 'rxjs';
import { AccessControlService } from '../services/access-control';
import { FirebaseService } from '../services/firebase';
import { Utils } from '../services/utils';

@Injectable({
  providedIn: 'root'
})
export class NoAuthGuard implements CanActivate {

  firebaseSvc = inject(FirebaseService);
  utilsSvc = inject(Utils);
  accessControl = inject(AccessControlService);

  canActivate(
    route: ActivatedRouteSnapshot,
    state: RouterStateSnapshot): Observable<boolean | UrlTree> | Promise<boolean | UrlTree> | boolean | UrlTree {

    return new Promise((resolve) => {
      this.firebaseSvc.getAuth().onAuthStateChanged(async (auth) => {
        if (!auth) {
          resolve(true);
          return;
        }

        const user = this.utilsSvc.getFromLocalStorage('user');
        const destination = this.accessControl.getDefaultRoute(user?.role);

        if (destination) {
          await this.utilsSvc.routerLink(destination);
          resolve(false);
          return;
        }

        this.utilsSvc.presentToast({
          message: this.accessControl.getPlatformDeniedMessage(),
          color: 'warning',
          duration: 3000,
          position: 'middle',
          icon: 'shield-half-outline'
        });
        await this.firebaseSvc.signOut();
        resolve(true);
      });
    });
  }
}
