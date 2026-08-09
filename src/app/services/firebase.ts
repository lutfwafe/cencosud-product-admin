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
  persistentLocalCache,
  getDocsFromCache,
  query,
  where,
  orderBy,
  Timestamp,
  serverTimestamp,
  QuerySnapshot,
  DocumentData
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

interface ProductSyncState {
  lastSyncMs: number;
  cachedProductCount: number;
}

@Injectable({
  providedIn: 'root',
})
export class FirebaseService {

  utilsSvc = inject(Utils);

  // Estado global Reutilizable
  private productsSubject = new BehaviorSubject<Product[]>([]);
  products$ = this.productsSubject.asObservable();
  private productsListenerUnsubscribe: (() => void) | null = null;
  private productsListenerInitializing = false;
  private productsById = new Map<string, Product>();
  private lastProductsSyncMs = 0;

  private readonly productsSyncStateKey = 'products-sync-state-v1';
  // Relee como máximo unos minutos de cambios para tolerar diferencias de reloj.
  private readonly productsSyncOverlapMs = 5 * 60 * 1000;

  // Carga primero la caché persistente y luego escucha solo los productos
  // cuyo updatedAt cambió desde la última sincronización.
  initProductsListener() {
    if (this.productsListenerUnsubscribe || this.productsListenerInitializing) return;

    this.productsListenerInitializing = true;
    void this.startProductsListener();
  }

  private async startProductsListener() {
    const productsRef = collection(db, 'products');
    const savedState = this.readProductsSyncState();
    let cachedProductCount = 0;

    this.productsById.clear();

    try {
      const cachedSnapshot = await getDocsFromCache(productsRef);
      cachedSnapshot.docs.forEach(productDoc => this.upsertCachedProduct(productDoc.id, productDoc.data()));
      cachedProductCount = this.productsById.size;
      this.emitProducts();
    } catch (error) {
      // Una instalación nueva todavía no tiene documentos en IndexedDB.
      console.info('Caché de productos aún no disponible; se hará una sincronización completa.', error);
    }

    const hasCompleteCache = !!savedState && cachedProductCount === savedState.cachedProductCount;
    const shouldRunFullSync = !hasCompleteCache || !savedState?.lastSyncMs;
    this.lastProductsSyncMs = savedState?.lastSyncMs || 0;

    const productsQuery = shouldRunFullSync
      ? productsRef
      : query(
        productsRef,
        where(
          'updatedAt',
          '>=',
          Timestamp.fromMillis(Math.max(0, this.lastProductsSyncMs - this.productsSyncOverlapMs))
        )
      );

    let fullSyncCompleted = false;

    this.productsListenerUnsubscribe = onSnapshot(
      productsQuery,
      { includeMetadataChanges: true },
      snapshot => {
        if (shouldRunFullSync && !fullSyncCompleted) {
          // El listener emite primero lo que haya en IndexedDB. Esperamos la
          // respuesta del servidor antes de considerar completa la migración.
          if (snapshot.metadata.fromCache) return;

          this.applyProductsSnapshot(snapshot, true);
          fullSyncCompleted = true;
          return;
        }

        this.applyProductsSnapshot(snapshot, false);
      },
      error => {
        console.error('Error en el canal incremental de productos', error);
      }
    );

    this.productsListenerInitializing = false;
  }

  private applyProductsSnapshot(snapshot: QuerySnapshot<DocumentData>, replaceAll: boolean) {
    let maxUpdatedAt = this.lastProductsSyncMs;

    if (replaceAll) {
      this.productsById.clear();
      snapshot.docs.forEach(productDoc => {
        const data = productDoc.data({ serverTimestamps: 'estimate' });
        this.upsertCachedProduct(productDoc.id, data);
        maxUpdatedAt = Math.max(maxUpdatedAt, this.toMillis(data['updatedAt']));
      });

      // Los documentos antiguos no tienen updatedAt. Esta lectura completa es la
      // migración inicial; las escrituras futuras sí quedarán marcadas.
      maxUpdatedAt = Math.max(maxUpdatedAt, Date.now());
    } else {
      snapshot.docChanges().forEach(change => {
        const data = change.doc.data({ serverTimestamps: 'estimate' });

        if (change.type === 'removed') {
          this.productsById.delete(change.doc.id);
        } else {
          this.upsertCachedProduct(change.doc.id, data);
        }

        maxUpdatedAt = Math.max(maxUpdatedAt, this.toMillis(data['updatedAt']));
      });
    }

    this.lastProductsSyncMs = maxUpdatedAt;
    this.emitProducts();
    this.saveProductsSyncState();
  }

  private upsertCachedProduct(id: string, data: DocumentData) {
    if (data['deleted'] === true) {
      this.productsById.delete(id);
      return;
    }

    const { updatedAt, deleted, ...productData } = data;
    this.productsById.set(id, { id, ...productData } as Product);
  }

  private emitProducts() {
    this.productsSubject.next(Array.from(this.productsById.values()));
  }

  private toMillis(value: unknown): number {
    if (value instanceof Timestamp) return value.toMillis();

    if (value && typeof value === 'object' && 'seconds' in value) {
      return Number((value as { seconds: number }).seconds) * 1000;
    }

    return 0;
  }

  private readProductsSyncState(): ProductSyncState | null {
    try {
      const rawState = localStorage.getItem(this.productsSyncStateKey);
      return rawState ? JSON.parse(rawState) as ProductSyncState : null;
    } catch {
      return null;
    }
  }

  private saveProductsSyncState() {
    const state: ProductSyncState = {
      lastSyncMs: this.lastProductsSyncMs,
      cachedProductCount: this.productsById.size
    };

    localStorage.setItem(this.productsSyncStateKey, JSON.stringify(state));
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
    this.productsListenerInitializing = false;
    this.productsById.clear();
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

  getRecentMovementsRealTime(since: number, callback: (snapshot: any) => void, errorCallback: (error: any) => void) {
    const movementsQuery = query(
      collection(db, 'movements'),
      where('date', '>=', since),
      orderBy('date', 'desc')
    );

    return onSnapshot(movementsQuery, callback, errorCallback);
  }

  getCollection(path: string) { return getDocs(collection(db, path)); }
  setDocument(path: string, data: any) {
    const payload = path.startsWith('products/')
      ? { ...data, deleted: false, updatedAt: serverTimestamp() }
      : data;
    return setDoc(doc(db, path), payload);
  }
  updateDocument(path: string, data: any) {
    const payload = path.startsWith('products/')
      ? { ...data, updatedAt: serverTimestamp() }
      : data;
    return updateDoc(doc(db, path), payload);
  }
  deleteDocument(path: string) {
    // Los productos se eliminan lógicamente para que los otros dispositivos
    // reciban la baja como un cambio incremental, incluso si estaban offline.
    if (path.startsWith('products/')) {
      return updateDoc(doc(db, path), { deleted: true, updatedAt: serverTimestamp() });
    }
    return deleteDoc(doc(db, path));
  }
  addDocument(path: string, data: any) {
    const payload = path === 'products'
      ? { ...data, deleted: false, updatedAt: serverTimestamp() }
      : data;
    return addDoc(collection(db, path), payload);
  }
  async getDocument(path: string) { return (await getDoc(doc(db, path))).data(); }
}
