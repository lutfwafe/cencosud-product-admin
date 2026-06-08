import { Injectable, inject } from '@angular/core';

// 👇 1. Importamos las funciones de inicialización nativas y el entorno
import { initializeApp, getApps } from 'firebase/app';
import { environment } from 'src/environments/environment';

// ===== Firebase Auth =====
import { getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword, updateProfile, sendPasswordResetEmail } from 'firebase/auth';
import { User } from '../models/user.model';

// ===== Firebase Firestore =====
import { getFirestore, setDoc, doc, getDoc, addDoc, collection, updateDoc, deleteDoc, getDocs } from 'firebase/firestore';
import { Utils } from './utils';

// 👇 2. INICIALIZACIÓN INMEDIATA: Forzamos la creación de la App de Firebase 
// en cuanto el archivo es leído por el navegador, adelantándonos a los guardianes.
if (!getApps().length) {
  initializeApp(environment.firebaseConfig);
}

@Injectable({
  providedIn: 'root',
})
export class FirebaseService {

  utilsSvc = inject(Utils);

  //===== Autenticación =====

  getAuth() {
    return getAuth();
  }

  //== Acceder ==
  signIn(user: User) {
    return signInWithEmailAndPassword(getAuth(), user.email, user.password);
  }

  //== Crear usuario ==
  signUp(user: User) {
    return createUserWithEmailAndPassword(getAuth(), user.email, user.password);
  }

  //== Actualizar usuario ==
  updateUser(displayName: string) {
    return updateProfile(getAuth().currentUser!, { displayName });
  }

  //==== Enviar mail para restablecer contraseña ====
  sendRecoveryEmail(email: string) {
    return sendPasswordResetEmail(getAuth(), email);
  }

  //==== Cerrar sesión ====
  signOut() {
    getAuth().signOut();
    localStorage.removeItem('user');
    this.utilsSvc.routerLink('/auth');
  }

  // =========== Base de Datos (Firestore Nativo) ===========

  // ===== Obtener colección =====
  getCollection(path: string) {
    return getDocs(collection(getFirestore(), path));
  }

  // ===== Setear un documento ====
  setDocument(path: string, data: any) {
    return setDoc(doc(getFirestore(), path), data);
  }

  // ===== Actualizar un documento ====
  updateDocument(path: string, data: any) {
    return updateDoc(doc(getFirestore(), path), data);
  }

  // ===== Eliminar un documento ====
  deleteDocument(path: string) {
    return deleteDoc(doc(getFirestore(), path));
  }

  // ===== Agregar un documento ====
  addDocument(path: string, data: any) {
    return addDoc(collection(getFirestore(), path), data);
  }

  //===== Obtener documento =====
  async getDocument(path: string) {
    return (await getDoc(doc(getFirestore(), path))).data();
  }
}