import { Injectable } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { UserRole } from '../models/user.model';

export type StoredUserRole = UserRole | 'operator' | null | undefined;

@Injectable({
  providedIn: 'root'
})
export class AccessControlService {

  isNativeApp(): boolean {
    return Capacitor.isNativePlatform();
  }

  normalizeRole(role: StoredUserRole): UserRole | null {
    if (role === 'operator') return 'movilizador';
    return ['admin', 'backoffice', 'movilizador'].includes(role as string)
      ? role as UserRole
      : null;
  }

  canAccessOperationalApp(role: StoredUserRole): boolean {
    const normalizedRole = this.normalizeRole(role);
    return this.isNativeApp()
      && (normalizedRole === 'admin' || normalizedRole === 'movilizador');
  }

  canAccessBackoffice(role: StoredUserRole): boolean {
    const normalizedRole = this.normalizeRole(role);
    return !this.isNativeApp()
      && (normalizedRole === 'admin' || normalizedRole === 'backoffice');
  }

  getDefaultRoute(role: StoredUserRole): string | null {
    if (this.canAccessBackoffice(role)) return '/main/admin-dashboard';
    if (this.canAccessOperationalApp(role)) return '/main/home';
    return null;
  }

  getPlatformDeniedMessage(): string {
    return this.isNativeApp()
      ? 'Este perfil no tiene acceso a la App operativa.'
      : 'Este perfil solo puede acceder desde la App instalada.';
  }
}
