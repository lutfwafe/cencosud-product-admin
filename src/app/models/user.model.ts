export type UserRole = 'admin' | 'backoffice' | 'movilizador';

export interface User {
    uid: string,
    email: string,
    password?: string,
    name: string,
    role?: UserRole;
}
