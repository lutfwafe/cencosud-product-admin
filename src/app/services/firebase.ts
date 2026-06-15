import { Injectable, inject } from '@angular/core';
import { initializeApp, getApps, getApp } from 'firebase/app';
import { environment } from 'src/environments/environment';

// ===== Firebase Auth =====
import { getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword, updateProfile, sendPasswordResetEmail } from 'firebase/auth';
import { User } from '../models/user.model';

// ===== Firebase Firestore =====
import {
  getFirestore,
  setDoc,
  doc,
  getDoc,
  addDoc,
  collection,
  updateDoc,
  deleteDoc,
  getDocs,
  onSnapshot,
  initializeFirestore // <-- Requerido para reconfigurar el comportamiento de red
} from 'firebase/firestore';
import { Utils } from './utils';

// 🟢 Inicialización limpia de la aplicación core
const app = getApps().length === 0 ? initializeApp(environment.firebaseConfig) : getApp();

let db: any;

try {
  // 🟢 FORZADO ESTRICTO: Obligamos a la base de datos a comunicarse por peticiones HTTPS estándar
  db = initializeFirestore(app, {
    experimentalForceLongPolling: true,
    experimentalAutoDetectLongPolling: false // Desactiva la reconexión automática a WebSockets
  });
} catch (e) {
  // Si la instancia ya fue creada en la carga inicial, recuperamos la configuración existente
  db = getFirestore(app);
}

const auth = getAuth(app);

@Injectable({
  providedIn: 'root',
})
export class FirebaseService {

  utilsSvc = inject(Utils);

  //===== Autenticación =====
  getAuth() { return auth; }
  signIn(user: User) { return signInWithEmailAndPassword(auth, user.email, user.password); }
  signUp(user: User) { return createUserWithEmailAndPassword(auth, user.email, user.password); }
  updateUser(displayName: string) { return updateProfile(auth.currentUser!, { displayName }); }
  sendRecoveryEmail(email: string) { return sendPasswordResetEmail(auth, email); }
  signOut() {
    auth.signOut();
    localStorage.removeItem('user');
    this.utilsSvc.routerLink('/auth');
  }

  // =========== Base de Datos (Firestore Nativo) ===========

  getCollectionRealTime(path: string, callback: (snapshot: any) => void, errorCallback: (error: any) => void) {
    return onSnapshot(collection(db, path), callback, errorCallback);
  }

  getCollection(path: string) { return getDocs(collection(db, path)); }
  setDocument(path: string, data: any) { return setDoc(doc(db, path), data); }
  updateDocument(path: string, data: any) { return updateDoc(doc(db, path), data); }
  deleteDocument(path: string) { return deleteDoc(doc(db, path)); }
  addDocument(path: string, data: any) { return addDoc(collection(db, path), data); }
  async getDocument(path: string) { return (await getDoc(doc(db, path))).data(); }
}