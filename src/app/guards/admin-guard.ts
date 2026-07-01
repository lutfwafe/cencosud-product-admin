import { Injectable, inject } from '@angular/core';
import { CanActivate } from '@angular/router';
import { Utils } from '../services/utils';

@Injectable({
  providedIn: 'root'
})
export class AdminGuard implements CanActivate {

  utilsSvc = inject(Utils);

  canActivate(): boolean {
    const user = this.utilsSvc.getFromLocalStorage('user');

    if (user && user.role === 'admin') {
      return true; // Es admin, lo dejamos pasar a la vista web
    } else {
      // Es operario, lo bloqueamos y lo devolvemos al inicio
      this.utilsSvc.presentToast({
        message: 'Acceso denegado. Solo para Administradores.',
        color: 'danger',
        duration: 3000,
        position: 'middle',
        icon: 'shield-half-outline'
      });
      this.utilsSvc.routerLink('/main/home');
      return false;
    }
  }
}