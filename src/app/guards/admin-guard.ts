import { Injectable, inject } from '@angular/core';
import { CanActivate } from '@angular/router';
import { AccessControlService } from '../services/access-control';
import { FirebaseService } from '../services/firebase';
import { Utils } from '../services/utils';

@Injectable({
  providedIn: 'root'
})
export class AdminGuard implements CanActivate {

  utilsSvc = inject(Utils);
  accessControl = inject(AccessControlService);
  firebaseSvc = inject(FirebaseService);

  async canActivate(): Promise<boolean> {
    const user = this.utilsSvc.getFromLocalStorage('user');
    const normalizedRole = this.accessControl.normalizeRole(user?.role);

    if (this.accessControl.canAccessBackoffice(normalizedRole)) {
      return true;
    }

    const destination = this.accessControl.getDefaultRoute(normalizedRole);
    if (destination) {
      this.utilsSvc.presentToast({
        message: 'El Backoffice Web solo está disponible desde un navegador.',
        color: 'warning',
        duration: 3000,
        position: 'middle',
        icon: 'shield-half-outline'
      });
      await this.utilsSvc.routerLink(destination);
      return false;
    }

    this.utilsSvc.presentToast({
      message: normalizedRole
        ? this.accessControl.getPlatformDeniedMessage()
        : 'Acceso denegado. Tu perfil no tiene un rol válido.',
      color: 'danger',
      duration: 3000,
      position: 'middle',
      icon: 'shield-half-outline'
    });
    await this.firebaseSvc.signOut();
    return false;
  }
}
