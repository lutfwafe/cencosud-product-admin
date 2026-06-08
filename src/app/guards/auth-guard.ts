import { Injectable, inject } from '@angular/core';
import { ActivatedRouteSnapshot, CanActivate, RouterStateSnapshot, UrlTree } from '@angular/router';
import { Observable } from 'rxjs';
import { FirebaseService } from '../services/firebase';
import { Utils } from '../services/utils';

@Injectable({
  providedIn: 'root'
})
export class AuthGuard implements CanActivate {

  firebaseSvc = inject(FirebaseService)
  utilsSvc = inject(Utils)

  canActivate(
    route: ActivatedRouteSnapshot,
    state: RouterStateSnapshot): Observable<boolean | UrlTree> | Promise<boolean | UrlTree> | boolean | UrlTree {

    return new Promise((resolve) => {
      this.firebaseSvc.getAuth().onAuthStateChanged((auth) => {

        // Buscamos el usuario aquí adentro para tener el valor en tiempo real
        let user = localStorage.getItem('user');

        if (auth) {
          if (user) {
            // Caso ideal: Ambos existen, lo dejamos pasar
            resolve(true);
          } else {
            // CASO CORREGIDO: Hay sesión en Firebase pero borraste el localStorage.
            // Forzamos el cierre de sesión limpio y lo redirigimos al login.
            this.firebaseSvc.signOut();
            resolve(false);
          }
        }
        else {
          // No hay sesión en ningún lado, al login
          this.utilsSvc.routerLink('/auth');
          resolve(false);
        }
      })
    });
  }

}