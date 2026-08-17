import { Injectable, inject } from '@angular/core';
import { CanActivate, CanActivateChild } from '@angular/router';
import { User, UserRole } from '../models/user.model';
import { AccessControlService } from '../services/access-control';
import { FirebaseService } from '../services/firebase';
import { Utils } from '../services/utils';

@Injectable({
  providedIn: 'root'
})
export class AppGuard implements CanActivate, CanActivateChild {

  utilsSvc = inject(Utils);
  accessControl = inject(AccessControlService);
  firebaseSvc = inject(FirebaseService);

  canActivate(): Promise<boolean> {
    return this.hasOperationalAccess();
  }

  canActivateChild(): Promise<boolean> {
    return this.hasOperationalAccess();
  }

  private async hasOperationalAccess(): Promise<boolean> {
    const user = this.utilsSvc.getFromLocalStorage('user') as
      (Omit<User, 'role'> & { role?: UserRole | 'operator' }) | null;
    const normalizedRole = this.accessControl.normalizeRole(user?.role);

    // Compatibilidad con perfiles anteriores al RBAC actual.
    if (user?.role === 'operator') {
      this.utilsSvc.saveInLocalStorage('user', { ...user, role: 'movilizador' });
    }

    if (this.accessControl.canAccessOperationalApp(normalizedRole)) {
      return true;
    }

    const destination = this.accessControl.getDefaultRoute(normalizedRole);
    if (destination) {
      this.utilsSvc.presentToast({
        message: 'En el navegador ingresarás directamente al Backoffice Web.',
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
        : 'Tu perfil no tiene un rol válido asignado.',
      color: 'danger',
      duration: 3000,
      position: 'middle',
      icon: 'shield-half-outline'
    });
    await this.firebaseSvc.signOut();
    return false;
  }
}
