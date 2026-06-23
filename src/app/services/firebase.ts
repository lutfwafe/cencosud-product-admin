import { Injectable, inject } from '@angular/core';
import { initializeApp, getApps, getApp } from 'firebase/app';
import { environment } from 'src/environments/environment';
import { BehaviorSubject } from 'rxjs';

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
  initializeFirestore,
  persistentLocalCache // 🟢 Dejamos solo la caché persistente local nativa
} from 'firebase/firestore';
import { Utils } from './utils';
import { Product } from '../models/product.model';

// 🟢 Inicialización limpia de la aplicación core
const app = getApps().length === 0 ? initializeApp(environment.firebaseConfig) : getApp();

let db: any;

try {
  db = initializeFirestore(app, {
    // 🟢 CONFIGURACIÓN EXCLUSIVA PARA APK: 
    // Eliminamos 'persistentMultipleTabManager' porque en el celular no hay múltiples pestañas.
    // Esto evita que Firestore invalide los tokens de caché local al cambiar de pantalla.
    localCache: persistentLocalCache({})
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

  // Estado global Reutilizable
  private productsSubject = new BehaviorSubject<Product[]>([]);
  products$ = this.productsSubject.asObservable();
  private productsListenerUnsubscribe: any = null;

  // Inicializador único del canal (delta Sync + LocalStorage)
  initProductsListener() {
    if (this.productsListenerUnsubscribe) return;

    this.productsListenerUnsubscribe = this.getCollectionRealTime('products',
      (snapshot) => {
        const productsList = snapshot.docs.map((doc: any) => ({
          id: doc.id,
          ...doc.data()
        } as Product));

        this.productsSubject.next(productsList);
      },
      (error) => {
        console.error("error en el canal de racks", error);
      }
    );
  }

  // Obtener el valor instantáneo que ya está en memoria sin consultar a la red
  getProductsCurrentValue(): Product[] {
    return this.productsSubject.getValue();
  }

  // Limpieza de seguridad al cerrar sesión
  disconnectProductsListener() {
    if (this.productsListenerUnsubscribe) {
      this.productsListenerUnsubscribe();
      this.productsListenerUnsubscribe = null;
    }
    this.productsSubject.next([]);
  }

  // ===== Autenticación =====
  getAuth() { return auth; }
  signIn(user: User) { return signInWithEmailAndPassword(auth, user.email, user.password); }
  signUp(user: User) { return createUserWithEmailAndPassword(auth, user.email, user.password); }
  updateUser(displayName: string) { return updateProfile(auth.currentUser!, { displayName }); }
  sendRecoveryEmail(email: string) { return sendPasswordResetEmail(auth, email); }
  signOut() {
    this.disconnectProductsListener();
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