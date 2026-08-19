import { Injectable, inject } from '@angular/core';
import { deleteApp, initializeApp, getApps, getApp } from 'firebase/app';
import { environment } from 'src/environments/environment';
import { BehaviorSubject } from 'rxjs';

// ===== Firebase Auth =====
import { deleteUser, getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword, updateProfile, sendPasswordResetEmail } from 'firebase/auth';
import { User, UserRole } from '../models/user.model';

// ===== Firebase Firestore =====
import {
  getFirestore,
  setDoc,
  doc,
  getDoc,
  getDocFromServer,
  addDoc,
  collection,
  updateDoc,
  deleteDoc,
  getDocs,
  getDocsFromServer,
  onSnapshot,
  initializeFirestore,
  persistentLocalCache,
  query,
  where,
  orderBy,
  limit,
  Timestamp,
  serverTimestamp,
  writeBatch,
  increment,
  runTransaction,
  QuerySnapshot,
  DocumentData
} from 'firebase/firestore';
import { Utils } from './utils';
import { Product } from '../models/product.model';
import { FirestoreIndexedCache } from './firestore-indexed-cache';

type CachedProduct = Product & { id: string };

interface PickBatchQueueItem {
  productId: string;
  sap: string;
  accumulatedDelta: number;
  firstQueuedAt: number;
  lastQueuedAt: number;
  revision: number;
}

type PickQueueResult = 'queued' | 'skipped-unassigned' | 'skipped-not-found' | 'skipped-invalid';

export type PickingRollStatus = 'picking' | 'closing' | 'closed';

export interface PickingRollCloseItem {
  rowIndex: string | number;
  sap: unknown;
  amount: number;
  productName?: string;
  ean?: string;
  dun14?: string;
  location?: string;
  documentNumber?: string;
  unitOfMeasure?: string;
  unitsPerBox?: number;
  stock?: number;
  inventoryRegistered?: boolean;
  hasAssignedLocation?: boolean;
}

export interface PickingRollConversionLine {
  sap: string;
  pickedAmount: number;
  unitOfMeasure: string;
  unitsPerBox: number;
  inventoryUnits: number;
}

export interface PickingRollConversionPreview {
  totalInventoryUnits: number;
  lines: PickingRollConversionLine[];
  uncontrolledItems: PickingRollUncontrolledItem[];
}

export interface PickingRollUncontrolledItem {
  sap: string;
  productName: string;
  amount: number;
  unitOfMeasure: string;
  reason: 'not-registered-without-location';
}

export interface PickingRollMovement {
  date: number;
  type: 'outbound';
  productName: string;
  sap: string;
  ean: string;
  dun14: string;
  amount: number;
  operatorMode: 'units';
  newStock: number;
  userName: string;
  location: string;
  rollName: string;
  source: 'picking' | 'picking-unit-correction';
  closureId: string;
  pickedAmount: number;
  pickedUnit: string;
  unitsPerBox: number;
}

export interface PickingRollClosure {
  closureId: string;
  status: 'picking' | 'closed';
  sheetsSynced: boolean;
  sheetsSyncVersion: number;
  movements: PickingRollMovement[];
  uncontrolledItems: PickingRollUncontrolledItem[];
  requiresUnitConversion: boolean;
}

export interface PickingRollCloseResult extends PickingRollClosure {
  result: 'closed' | 'corrected' | 'already-closed';
  adjustedCount: number;
}

interface PickingRollClosureDocument {
  closureId: string;
  data: DocumentData;
}

const app = getApps().length === 0 ? initializeApp(environment.firebaseConfig) : getApp();

let db: any;

try {
  db = initializeFirestore(app, {
    localCache: persistentLocalCache({})
  });
} catch (e) {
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
  private productsListenerUnsubscribe: (() => void) | null = null;
  private productsListenerInitializing = false;
  private productsById = new Map<string, CachedProduct>();
  private lastProductsSyncMs = 0;
  private productsListenerEpoch = 0;
  private productsRebaseTimer: any = null;
  private productsRetryTimer: any = null;
  private productsInitializationPromise: Promise<void> | null = null;

  private readonly indexedCache = new FirestoreIndexedCache();
  private readonly productsCursorKey = 'products-cursor-v2';

  private movementsById = new Map<string, any>();
  private movementsListenerUnsubscribe: (() => void) | null = null;
  private movementsListenerInitializing = false;
  private movementsListenerEpoch = 0;
  private movementsRebaseTimer: any = null;
  private movementsRetryTimer: any = null;
  private lastMovementsSyncMs = 0;
  private readonly movementSubscribers = new Map<
    (snapshot: any) => void,
    { since: number; errorCallback: (error: any) => void }
  >();
  private readonly movementsCursorKey = 'movements-cursor-v2';
  private readonly dashboardMovementsLimit = 250;

  // Cola heredada: solo se limpia al cerrar rolls creados con versiones anteriores.
  // El temporizador automático ya no se inicia.
  private readonly BATCH_QUEUE_KEY = 'pending_picking_stock_v1';
  private readonly BATCH_STARTED_AT_KEY = 'pending_picking_stock_started_at_v2';
  private readonly BATCH_LAST_SYNC_KEY = 'last_batch_sync_timestamp';
  private readonly TWO_HOURS_MS = 2 * 60 * 60 * 1000;
  private readonly BATCH_RETRY_MS = 5 * 60 * 1000;
  private batchDueTimer: any = null;
  private batchFlushInProgress = false;

  // =========================================================================
  // CIERRE EXPLÍCITO DE ROLLS
  // =========================================================================

  async getPickingRollClosure(
    groupCode: string,
    rollName: string,
    items: PickingRollCloseItem[]
  ): Promise<PickingRollClosure> {
    const stableClosureId = this.buildPickingRollClosureId(groupCode, rollName, items);
    const closureDocument = await this.findPickingRollClosure(groupCode, rollName, items);

    if (!closureDocument) {
      const closureId = stableClosureId;
      return { closureId, status: 'picking', sheetsSynced: false, sheetsSyncVersion: 0, movements: [], uncontrolledItems: [], requiresUnitConversion: false };
    }

    const { closureId, data } = closureDocument;
    const requiresUnitConversion = Number(data?.['conversionVersion'] || 1) < 2 &&
      items.some(item => this.shouldControlPickingInventory(item) && this.isBoxUnit(item.unitOfMeasure));
    return {
      closureId,
      status: 'closed',
      sheetsSynced: data?.['sheetsSynced'] === true,
      sheetsSyncVersion: Number(data?.['sheetsSyncVersion'] || 0),
      movements: Array.isArray(data?.['movements']) ? data['movements'] : [],
      uncontrolledItems: Array.isArray(data?.['uncontrolledItems']) ? data['uncontrolledItems'] : [],
      requiresUnitConversion
    };
  }

  watchPickingRollClosures(
    groupCode: string,
    onChange: () => void,
    onError?: (error: unknown) => void
  ): () => void {
    const normalizedGroupCode = String(groupCode || '').trim().toUpperCase();
    if (!normalizedGroupCode) return () => undefined;

    const closuresQuery = query(
      collection(db, 'pickingRollClosures'),
      where('groupCode', '==', normalizedGroupCode)
    );

    return onSnapshot(
      closuresQuery,
      () => onChange(),
      error => {
        console.warn(`No se pudo escuchar el estado de los rolls de ${normalizedGroupCode}.`, error);
        onError?.(error);
      }
    );
  }

  async getPickingRollConversionPreview(items: PickingRollCloseItem[]): Promise<PickingRollConversionPreview> {
    const controlledItems = (items || []).filter(item => this.shouldControlPickingInventory(item));
    await this.hydratePickingUnitsPerBox(controlledItems);
    const lines = controlledItems.map(item => this.buildPickingConversionLine(item, undefined));

    return {
      totalInventoryUnits: lines.reduce((sum, line) => sum + line.inventoryUnits, 0),
      lines,
      uncontrolledItems: this.getUncontrolledPickingItems(items)
    };
  }

  async closePickingRoll(params: {
    groupCode: string;
    groupName?: string;
    rollName: string;
    items: PickingRollCloseItem[];
    user?: Partial<User> | null;
  }): Promise<PickingRollCloseResult> {
    const validItems = (params.items || []).filter(item => {
      const amount = Number(item.amount);
      return this.normalizeSap(item.sap) && Number.isFinite(amount) && amount > 0;
    });

    if (validItems.length === 0) {
      throw new Error('El roll no contiene productos válidos para cerrar.');
    }
    if (validItems.length !== (params.items || []).length) {
      throw new Error('No se puede cerrar: uno o más productos tienen una cantidad de picking inválida.');
    }

    const controlledItems = validItems.filter(item => this.shouldControlPickingInventory(item));
    await this.hydratePickingUnitsPerBox(controlledItems);
    const uncontrolledItems = this.getUncontrolledPickingItems(validItems);

    const requestedBySap = new Map<string, PickingRollCloseItem[]>();
    controlledItems.forEach(item => {
      const sap = this.normalizeSap(item.sap);
      const current = requestedBySap.get(sap) || [];
      current.push(item);
      requestedBySap.set(sap, current);
    });
    if (requestedBySap.size > 240) {
      throw new Error('El roll supera el máximo de 240 SKU. Divide el contenido antes de cerrarlo.');
    }

    const existingClosure = await this.findPickingRollClosure(params.groupCode, params.rollName, validItems);
    const closureId = existingClosure?.closureId || this.buildPickingRollClosureId(params.groupCode, params.rollName, validItems);
    const closureRef = doc(db, `pickingRollClosures/${closureId}`);
    const closedAt = Date.now();
    const userName = params.user?.name || params.user?.email || 'Operario';

    const transactionResult = await runTransaction(db, async transaction => {
      const existingClosure = await transaction.get(closureRef);
      const existingClosureData = existingClosure.exists() ? existingClosure.data() : null;
      const alreadyClosed = existingClosureData?.['status'] === 'closed';
      const alreadyConverted = alreadyClosed && Number(existingClosureData?.['conversionVersion'] || 1) >= 2;
      if (alreadyConverted) {
        const movements: PickingRollMovement[] = Array.isArray(existingClosureData?.['movements'])
          ? existingClosureData['movements']
          : [];
        return {
          result: 'already-closed' as const,
          sheetsSynced: existingClosureData?.['sheetsSynced'] === true,
          sheetsSyncVersion: Number(existingClosureData?.['sheetsSyncVersion'] || 0),
          movements,
          uncontrolledItems: Array.isArray(existingClosureData?.['uncontrolledItems'])
            ? existingClosureData['uncontrolledItems']
            : uncontrolledItems
        };
      }

      const productRequests = Array.from(requestedBySap.entries()).map(([sap, items]) => {
        const sheetStock = Number(items[0]?.stock);
        return {
          sap,
          items,
          sheetStock
        };
      });

      const previousMovements: PickingRollMovement[] = alreadyClosed && Array.isArray(existingClosureData?.['movements'])
        ? existingClosureData['movements']
        : [];
      const movements: PickingRollMovement[] = productRequests.map<PickingRollMovement>(productRequest => {
        const currentStock = productRequest.sheetStock;
        if (!Number.isFinite(currentStock) || currentStock < 0) {
          throw new Error(`No se pudo validar el stock de Google Sheets para SAP ${productRequest.sap}. Actualiza los pedidos e inténtalo nuevamente.`);
        }
        const conversionLines = productRequest.items.map(item =>
          this.buildPickingConversionLine(item, item.unitsPerBox)
        );
        const requiredInventoryUnits = conversionLines.reduce((sum, line) => sum + line.inventoryUnits, 0);
        const previouslyDiscounted = previousMovements
          .filter(movement => this.normalizeSap(movement.sap) === productRequest.sap)
          .reduce((sum, movement) => sum + Number(movement.amount || 0), 0);
        const amountToDiscount = Math.max(0, requiredInventoryUnits - previouslyDiscounted);
        if (!Number.isFinite(currentStock) || currentStock < amountToDiscount) {
          throw new Error(`Stock insuficiente para SAP ${productRequest.sap}: el picking equivale a ${requiredInventoryUnits} unidades, faltan descontar ${amountToDiscount} y hay ${currentStock || 0}.`);
        }

        const pickedUnits = Array.from(new Set(conversionLines.map(line => line.unitOfMeasure)));
        const factors = Array.from(new Set(conversionLines.map(line => line.unitsPerBox)));

        return {
          date: closedAt,
          type: 'outbound',
          productName: String(productRequest.items[0]?.productName || `SAP ${productRequest.sap}`),
          sap: productRequest.sap,
          ean: String(productRequest.items[0]?.ean || '-'),
          dun14: String(productRequest.items[0]?.dun14 || '-'),
          amount: amountToDiscount,
          operatorMode: 'units',
          newStock: currentStock - amountToDiscount,
          userName,
          location: String(productRequest.items[0]?.location || '-'),
          rollName: params.rollName,
          source: alreadyClosed ? 'picking-unit-correction' : 'picking',
          closureId,
          pickedAmount: productRequest.items.reduce((sum, item) => sum + Number(item.amount || 0), 0),
          pickedUnit: pickedUnits.length === 1 ? pickedUnits[0] : 'MIXTO',
          unitsPerBox: factors.length === 1 ? factors[0] : 0
        };
      }).filter(movement => movement.amount > 0);

      movements.forEach(movement => {
        const movementSuffix = alreadyClosed ? '_uom_v2' : '';
        const movementId = `${closureId}_${this.toSafeDocumentSegment(movement.sap)}${movementSuffix}`;
        transaction.set(doc(db, `movements/${movementId}`), movement);
      });

      transaction.set(closureRef, {
        status: 'closed',
        groupCode: String(params.groupCode || '').trim().toUpperCase(),
        groupName: params.groupName || '',
        rollName: params.rollName,
        closedAt,
        closedByUid: params.user?.uid || '',
        closedByName: userName,
        sheetsSynced: movements.length === 0,
        sheetsSyncVersion: movements.length === 0 ? 2 : 0,
        movements,
        uncontrolledItems,
        conversionVersion: 2,
        correctedAt: alreadyClosed ? closedAt : null,
        previousMovements: alreadyClosed ? previousMovements : [],
        rollIdentityVersion: 2,
        orderDocuments: this.getPickingOrderDocuments(validItems),
        itemCount: validItems.length,
        itemSaps: Array.from(new Set(validItems.map(item => this.normalizeSap(item.sap)).filter(Boolean)))
      });

      return {
        result: alreadyClosed ? 'corrected' as const : 'closed' as const,
        sheetsSynced: movements.length === 0,
        sheetsSyncVersion: movements.length === 0 ? 2 : 0,
        movements,
        uncontrolledItems
      };
    });

    return {
      closureId,
      status: 'closed',
      result: transactionResult.result,
      sheetsSynced: transactionResult.sheetsSynced,
      sheetsSyncVersion: transactionResult.sheetsSyncVersion,
      movements: transactionResult.movements,
      uncontrolledItems: transactionResult.uncontrolledItems,
      requiresUnitConversion: false,
      adjustedCount: transactionResult.movements.length
    };
  }

  async markPickingRollSheetsSynced(closureId: string): Promise<void> {
    await updateDoc(doc(db, `pickingRollClosures/${closureId}`), {
      sheetsSynced: true,
      sheetsSyncVersion: 2,
      sheetsSyncedAt: serverTimestamp()
    });
  }

  private buildPickingConversionLine(
    item: PickingRollCloseItem,
    productUnitsPerBox: unknown
  ): PickingRollConversionLine {
    const sap = this.normalizeSap(item.sap);
    const pickedAmount = Number(item.amount);
    const unitOfMeasure = this.normalizePickingUnit(item.unitOfMeasure);

    if (!sap || !Number.isFinite(pickedAmount) || pickedAmount <= 0) {
      throw new Error(`Cantidad inválida para SAP ${sap || '-'}.`);
    }

    if (!this.isBoxUnit(unitOfMeasure)) {
      return { sap, pickedAmount, unitOfMeasure, unitsPerBox: 1, inventoryUnits: pickedAmount };
    }

    const itemFactor = Number(item.unitsPerBox);
    const productFactor = Number(productUnitsPerBox);
    const unitsPerBox = Number.isFinite(itemFactor) && itemFactor > 0 ? itemFactor : productFactor;
    if (!Number.isFinite(unitsPerBox) || unitsPerBox <= 0) {
      throw new Error(`No se puede cerrar: SAP ${sap} está en ${unitOfMeasure}, pero no tiene configuradas las unidades por caja.`);
    }

    return {
      sap,
      pickedAmount,
      unitOfMeasure,
      unitsPerBox,
      inventoryUnits: pickedAmount * unitsPerBox
    };
  }

  private async hydratePickingUnitsPerBox(items: PickingRollCloseItem[]): Promise<void> {
    const boxItemsWithoutFactor = (items || []).filter(item => {
      const factor = Number(item.unitsPerBox);
      return this.isBoxUnit(item.unitOfMeasure) && (!Number.isFinite(factor) || factor <= 0);
    });
    if (boxItemsWithoutFactor.length === 0) return;

    // Google Sheets sigue siendo la fuente de stock y ubicación. Firebase se
    // consulta únicamente para completar el factor logístico de cada caja.
    await this.initProductsListener();
    const factorBySap = new Map<string, number>();
    this.productsById.forEach(product => {
      const sap = this.normalizeSap(product.sap);
      const factor = Number(product.unitsPerBox);
      if (sap && Number.isFinite(factor) && factor > 0 && !factorBySap.has(sap)) {
        factorBySap.set(sap, factor);
      }
    });

    boxItemsWithoutFactor.forEach(item => {
      const factor = factorBySap.get(this.normalizeSap(item.sap));
      if (factor) item.unitsPerBox = factor;
    });
  }

  private shouldControlPickingInventory(item: PickingRollCloseItem): boolean {
    const isExplicitlyNotRegistered = item.inventoryRegistered === false;
    const hasLocation = item.hasAssignedLocation === true || this.hasAssignedRack(item.location);
    return !(isExplicitlyNotRegistered && !hasLocation);
  }

  private getUncontrolledPickingItems(items: PickingRollCloseItem[]): PickingRollUncontrolledItem[] {
    return (items || [])
      .filter(item => !this.shouldControlPickingInventory(item))
      .map(item => ({
        sap: this.normalizeSap(item.sap),
        productName: String(item.productName || `SAP ${this.normalizeSap(item.sap) || '-'}`),
        amount: Number(item.amount || 0),
        unitOfMeasure: this.normalizePickingUnit(item.unitOfMeasure),
        reason: 'not-registered-without-location' as const
      }));
  }

  private normalizePickingUnit(value: unknown): string {
    const normalized = String(value ?? 'UN')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toUpperCase()
      .replace(/[._-]+/g, ' ')
      .replace(/\s+/g, ' ');
    return normalized || 'UN';
  }

  private isBoxUnit(value: unknown): boolean {
    const unit = this.normalizePickingUnit(value);
    return ['CS', 'CAJA', 'CAJAS', 'CJ', 'CJS', 'CASE', 'CASES', 'BOX', 'BOXES', 'BX'].includes(unit);
  }

  private buildPickingRollClosureId(
    groupCode: string,
    rollName: string,
    items: PickingRollCloseItem[]
  ): string {
    const orderDocuments = this.getPickingOrderDocuments(items);
    const fallbackRows = (items || [])
      .map(item => String(item.rowIndex ?? '').trim())
      .filter(Boolean)
      .sort();
    const orderIdentity = orderDocuments.length > 0
      ? `DOCS:${orderDocuments.join('|')}`
      : `ROWS:${fallbackRows.join('|')}`;
    const source = `V2|${String(groupCode || '').trim().toUpperCase()}|${String(rollName || '').trim().toUpperCase()}|${orderIdentity}`;
    return this.hashPickingRollIdentity(source);
  }

  private buildLegacyPickingRollClosureId(
    groupCode: string,
    rollName: string,
    items: PickingRollCloseItem[]
  ): string {
    const itemFingerprint = (items || [])
      .map(item => [
        String(item.rowIndex ?? '').trim(),
        this.normalizeSap(item.sap),
        String(Number(item.amount) || 0),
        String(item.documentNumber || '').trim()
      ].join(':'))
      .sort()
      .join('|');
    const source = `${String(groupCode || '').trim().toUpperCase()}|${String(rollName || '').trim().toUpperCase()}|${itemFingerprint}`;
    return this.hashPickingRollIdentity(source);
  }

  private hashPickingRollIdentity(source: string): string {
    let hash = 2166136261;
    let secondaryHash = 5381;
    for (let index = 0; index < source.length; index += 1) {
      hash ^= source.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
      secondaryHash = Math.imul(secondaryHash, 33) ^ source.charCodeAt(index);
    }
    return `roll_${(hash >>> 0).toString(36)}_${(secondaryHash >>> 0).toString(36)}`;
  }

  private getPickingOrderDocuments(items: PickingRollCloseItem[]): string[] {
    return Array.from(new Set(
      (items || [])
        .map(item => String(item.documentNumber || '').trim().toUpperCase())
        .filter(Boolean)
    )).sort();
  }

  private async findPickingRollClosure(
    groupCode: string,
    rollName: string,
    items: PickingRollCloseItem[]
  ): Promise<PickingRollClosureDocument | null> {
    const stableClosureId = this.buildPickingRollClosureId(groupCode, rollName, items);
    const legacyClosureId = this.buildLegacyPickingRollClosureId(groupCode, rollName, items);
    const exactIds = Array.from(new Set([stableClosureId, legacyClosureId]));
    const exactSnapshots = await Promise.all(
      exactIds.map(closureId => getDocFromServer(doc(db, `pickingRollClosures/${closureId}`)))
    );

    const exactMatch = exactSnapshots.find(snapshot => snapshot.exists() && snapshot.data()?.['status'] === 'closed');
    if (exactMatch) {
      const result = { closureId: exactMatch.id, data: exactMatch.data() };
      this.enrichPickingRollClosureIdentity(result, items);
      return result;
    }

    const normalizedGroupCode = String(groupCode || '').trim().toUpperCase();
    const normalizedRollName = String(rollName || '').trim().toUpperCase();
    if (!normalizedGroupCode || !normalizedRollName || items.length === 0) return null;

    const groupClosures = await getDocsFromServer(query(
      collection(db, 'pickingRollClosures'),
      where('groupCode', '==', normalizedGroupCode)
    ));
    const compatibleClosures = groupClosures.docs
      .filter(snapshot => snapshot.data()?.['status'] === 'closed')
      .filter(snapshot => String(snapshot.data()?.['rollName'] || '').trim().toUpperCase() === normalizedRollName)
      .filter(snapshot => this.isCompatiblePickingRollClosure(snapshot.data(), items))
      .sort((a, b) => Number(b.data()?.['closedAt'] || 0) - Number(a.data()?.['closedAt'] || 0));

    const compatibleMatch = compatibleClosures[0];
    if (!compatibleMatch) return null;

    const result = { closureId: compatibleMatch.id, data: compatibleMatch.data() };
    this.enrichPickingRollClosureIdentity(result, items);
    return result;
  }

  private isCompatiblePickingRollClosure(data: DocumentData, items: PickingRollCloseItem[]): boolean {
    const currentDocuments = this.getPickingOrderDocuments(items);
    const storedDocuments = Array.isArray(data?.['orderDocuments'])
      ? data['orderDocuments'].map((value: unknown) => String(value || '').trim().toUpperCase()).filter(Boolean).sort()
      : [];

    if (currentDocuments.length > 0 && storedDocuments.length > 0) {
      return currentDocuments.length === storedDocuments.length &&
        currentDocuments.every((documentNumber, index) => documentNumber === storedDocuments[index]);
    }

    const currentSaps = new Set((items || []).map(item => this.normalizeSap(item.sap)).filter(Boolean));
    const storedSaps = new Set<string>();
    const storedMovements = Array.isArray(data?.['movements']) ? data['movements'] : [];
    const uncontrolledItems = Array.isArray(data?.['uncontrolledItems']) ? data['uncontrolledItems'] : [];
    [...storedMovements, ...uncontrolledItems].forEach(item => {
      const sap = this.normalizeSap(item?.sap);
      if (sap) storedSaps.add(sap);
    });
    if (currentSaps.size === 0 || storedSaps.size === 0) return false;

    let matchingSaps = 0;
    currentSaps.forEach(sap => {
      if (storedSaps.has(sap)) matchingSaps += 1;
    });
    const currentCoverage = matchingSaps / currentSaps.size;
    const storedCoverage = matchingSaps / storedSaps.size;
    const sizeDifference = Math.abs(currentSaps.size - storedSaps.size);
    return currentCoverage >= 0.9 && storedCoverage >= 0.9 && sizeDifference <= 2;
  }

  private enrichPickingRollClosureIdentity(
    closure: PickingRollClosureDocument,
    items: PickingRollCloseItem[]
  ): void {
    const orderDocuments = this.getPickingOrderDocuments(items);
    if (orderDocuments.length === 0 || Array.isArray(closure.data?.['orderDocuments'])) return;

    void updateDoc(doc(db, `pickingRollClosures/${closure.closureId}`), {
      orderDocuments,
      itemCount: Number(closure.data?.['itemCount'] || items.length),
      itemSaps: Array.from(new Set(items.map(item => this.normalizeSap(item.sap)).filter(Boolean)))
    }).catch(error => {
      console.warn(`No se pudo completar la identidad del cierre ${closure.closureId}.`, error);
    });
  }

  private toSafeDocumentSegment(value: unknown): string {
    return this.normalizeSap(value).replace(/[^A-Z0-9_-]/g, '_') || 'sku';
  }

  private removeLegacyQueuedDiscounts(adjusted: Array<{ productId?: string; amount: number }>): void {
    const queue = this.getBatchQueue();
    adjusted.forEach(item => {
      const queueIndex = queue.findIndex(queued => queued.productId === item.productId);
      if (queueIndex < 0) return;
      queue[queueIndex].accumulatedDelta -= item.amount;
      if (queue[queueIndex].accumulatedDelta <= 0) queue.splice(queueIndex, 1);
    });
    this.saveBatchQueue(queue);
    if (queue.length === 0) {
      localStorage.removeItem(this.BATCH_STARTED_AT_KEY);
      if (this.batchDueTimer) clearTimeout(this.batchDueTimer);
      this.batchDueTimer = null;
    }
  }

  // =========================================================================
  // SISTEMA HEREDADO DE SINCRONIZACIÓN POR LOTE (DESACTIVADO)
  // =========================================================================

  private startBatchAutoSyncTimer() {
    void this.checkAndFlushAutoBatchSync();
    setInterval(() => {
      void this.checkAndFlushAutoBatchSync();
    }, 5 * 60 * 1000);

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') void this.checkAndFlushAutoBatchSync();
      });
    }
  }

  async queuePickStockDiscountBySap(sap: unknown, deltaAmount: number): Promise<PickQueueResult> {
    const normalizedSap = this.normalizeSap(sap);
    const amount = Number(deltaAmount);

    if (!normalizedSap || !Number.isFinite(amount) || amount <= 0) return 'skipped-invalid';

    await this.initProductsListener();
    const product = Array.from(this.productsById.values())
      .find(candidate => this.normalizeSap(candidate.sap) === normalizedSap);

    if (!product?.id) return 'skipped-not-found';
    if (!this.hasAssignedRack(product.location)) return 'skipped-unassigned';

    this.registerPickBatchChange(product.id, product.sap, amount);
    return 'queued';
  }

  private registerPickBatchChange(productId: string, sap: string, deltaAmount: number) {
    const queue = this.getBatchQueue();
    const existingIndex = queue.findIndex(item => item.productId === productId);
    const now = Date.now();
    const queueWasEmpty = queue.length === 0;

    if (existingIndex >= 0) {
      queue[existingIndex].accumulatedDelta += deltaAmount;
      queue[existingIndex].lastQueuedAt = now;
      queue[existingIndex].revision += 1;
    } else {
      queue.push({
        productId,
        sap,
        accumulatedDelta: deltaAmount,
        firstQueuedAt: now,
        lastQueuedAt: now,
        revision: 1
      });
    }

    this.saveBatchQueue(queue);
    if (queueWasEmpty || !localStorage.getItem(this.BATCH_STARTED_AT_KEY)) {
      localStorage.setItem(this.BATCH_STARTED_AT_KEY, now.toString());
    }
    void this.checkAndFlushAutoBatchSync();
  }

  private async checkAndFlushAutoBatchSync() {
    const queue = this.getBatchQueue();

    if (queue.length === 0) {
      localStorage.removeItem(this.BATCH_STARTED_AT_KEY);
      if (this.batchDueTimer) clearTimeout(this.batchDueTimer);
      this.batchDueTimer = null;
      return;
    }

    const fallbackStartedAt = Math.min(...queue.map(item => item.firstQueuedAt));
    const savedStartedAt = Number(localStorage.getItem(this.BATCH_STARTED_AT_KEY));
    const startedAt = Number.isFinite(savedStartedAt) && savedStartedAt > 0
      ? savedStartedAt
      : fallbackStartedAt;

    localStorage.setItem(this.BATCH_STARTED_AT_KEY, startedAt.toString());
    const remainingMs = startedAt + this.TWO_HOURS_MS - Date.now();

    if (remainingMs <= 0) {
      await this.flushBatchToFirebase();
    } else {
      this.scheduleBatchDueCheck(remainingMs);
    }
  }

  private scheduleBatchDueCheck(remainingMs: number) {
    if (this.batchDueTimer) clearTimeout(this.batchDueTimer);
    this.batchDueTimer = setTimeout(() => {
      this.batchDueTimer = null;
      void this.checkAndFlushAutoBatchSync();
    }, Math.max(0, remainingMs));
  }

  private async flushBatchToFirebase(): Promise<boolean> {
    const queue = this.getBatchQueue();
    if (queue.length === 0 || this.batchFlushInProgress) return false;

    this.batchFlushInProgress = true;
    let committedSkuCount = 0;
    let flushFailed = false;

    try {
      // Firestore admite hasta 500 escrituras por batch. Dejamos margen para
      // que una cola grande siga procesándose sin perder descuentos.
      for (let offset = 0; offset < queue.length; offset += 450) {
        const chunk = queue.slice(offset, offset + 450);
        const batch = writeBatch(db);

        chunk.forEach(item => {
          const docRef = doc(db, `products/${item.productId}`);
          batch.update(docRef, {
            stock: increment(-item.accumulatedDelta),
            updatedAt: serverTimestamp()
          });
        });

        await batch.commit();
        committedSkuCount += chunk.length;
        this.removeCommittedBatchItems(chunk);
      }

      localStorage.setItem(this.BATCH_LAST_SYNC_KEY, Date.now().toString());

      this.utilsSvc.presentToast({
        message: `Sincronización automática de picking ejecutada (${committedSkuCount} SKUs).`,
        color: 'success',
        duration: 2500,
        position: 'bottom'
      });

      return true;
    } catch (error) {
      flushFailed = true;
      console.error('Error en batch de 2 horas:', error);
      return false;
    } finally {
      this.batchFlushInProgress = false;
      this.resetBatchWindowFromPendingQueue(flushFailed ? this.BATCH_RETRY_MS : 0);
    }
  }

  private removeCommittedBatchItems(committedItems: PickBatchQueueItem[]) {
    const currentQueue = this.getBatchQueue();

    committedItems.forEach(committed => {
      const currentIndex = currentQueue.findIndex(item => item.productId === committed.productId);
      if (currentIndex < 0) return;

      const current = currentQueue[currentIndex];
      if (current.revision === committed.revision) {
        currentQueue.splice(currentIndex, 1);
        return;
      }

      current.accumulatedDelta -= committed.accumulatedDelta;
      if (current.accumulatedDelta <= 0) {
        currentQueue.splice(currentIndex, 1);
      } else {
        current.firstQueuedAt = current.lastQueuedAt;
      }
    });

    this.saveBatchQueue(currentQueue);
  }

  private resetBatchWindowFromPendingQueue(minimumDelayMs: number) {
    const pendingQueue = this.getBatchQueue();
    if (pendingQueue.length === 0) {
      localStorage.removeItem(this.BATCH_STARTED_AT_KEY);
      if (this.batchDueTimer) clearTimeout(this.batchDueTimer);
      this.batchDueTimer = null;
      return;
    }

    const nextStartedAt = Math.min(...pendingQueue.map(item => item.firstQueuedAt));
    localStorage.setItem(this.BATCH_STARTED_AT_KEY, nextStartedAt.toString());
    const remainingMs = nextStartedAt + this.TWO_HOURS_MS - Date.now();
    this.scheduleBatchDueCheck(Math.max(remainingMs, minimumDelayMs));
  }

  private getBatchQueue(): PickBatchQueueItem[] {
    try {
      const raw = localStorage.getItem(this.BATCH_QUEUE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];

      return parsed
        .map((item: any) => {
          const fallbackTime = Number(item.firstQueuedAt || item.timestamp || Date.now());
          return {
            productId: String(item.productId || ''),
            sap: String(item.sap || ''),
            accumulatedDelta: Number(item.accumulatedDelta || 0),
            firstQueuedAt: fallbackTime,
            lastQueuedAt: Number(item.lastQueuedAt || item.timestamp || fallbackTime),
            revision: Number(item.revision || 1)
          } as PickBatchQueueItem;
        })
        .filter(item => item.productId && Number.isFinite(item.accumulatedDelta) && item.accumulatedDelta > 0);
    } catch {
      return [];
    }
  }

  private saveBatchQueue(queue: PickBatchQueueItem[]) {
    if (queue.length === 0) localStorage.removeItem(this.BATCH_QUEUE_KEY);
    else localStorage.setItem(this.BATCH_QUEUE_KEY, JSON.stringify(queue));
  }

  private normalizeSap(value: unknown): string {
    const raw = String(value ?? '').trim().toUpperCase();
    if (!raw) return '';
    return raw.replace(/\.0+$/, '').replace(/^0+(?=\d)/, '');
  }

  private hasAssignedRack(value: unknown): boolean {
    const location = String(value ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLowerCase()
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (!location) return false;
    const unassignedValues = [
      'n/a', 'na', 'null', 'undefined', 'pendiente', 'por asignar', 'sin rack'
    ];
    const unassignedPrefixes = [
      'sin asignar', 'sin assignar', 'sin ubicacion', 'no asignado', 'no asignada'
    ];

    return !unassignedValues.includes(location) &&
      !unassignedPrefixes.some(prefix => location.startsWith(prefix));
  }

  // =========================================================================
  // CANAL INCREMENTAL DE PRODUCTOS Y CACHÉ LOCAL
  // =========================================================================

  initProductsListener(): Promise<void> {
    if (this.productsListenerUnsubscribe) return Promise.resolve();
    if (this.productsInitializationPromise) return this.productsInitializationPromise;

    this.productsListenerInitializing = true;
    this.productsInitializationPromise = this.startProductsSync().finally(() => {
      this.productsInitializationPromise = null;
    });
    return this.productsInitializationPromise;
  }

  private async startProductsSync() {
    const productsRef = collection(db, 'products');
    this.productsById.clear();

    try {
      const [cachedProducts, savedCursor] = await Promise.all([
        this.indexedCache.getAll<CachedProduct>('products'),
        this.indexedCache.getMeta<number>(this.productsCursorKey)
      ]);

      cachedProducts.forEach(product => this.productsById.set(product.id, product));
      this.lastProductsSyncMs = savedCursor || 0;

      if (this.lastProductsSyncMs > 0) {
        this.emitProducts();
      } else {
        const initialSnapshot = await getDocsFromServer(productsRef);
        let maxUpdatedAt = 0;

        this.productsById.clear();
        initialSnapshot.docs.forEach(productDoc => {
          const data = productDoc.data();
          this.upsertCachedProduct(productDoc.id, data);
          maxUpdatedAt = Math.max(maxUpdatedAt, this.toMillis(data['updatedAt']));
        });

        this.lastProductsSyncMs = maxUpdatedAt || Date.now();
        await Promise.all([
          this.indexedCache.replaceAll('products', Array.from(this.productsById.values())),
          this.indexedCache.setMeta(this.productsCursorKey, this.lastProductsSyncMs)
        ]);
        this.emitProducts();
      }

      this.productsListenerInitializing = false;
      this.attachProductsDeltaListener();
    } catch (error) {
      this.productsListenerInitializing = false;
      console.error('No se pudo iniciar la caché incremental de productos', error);
      this.scheduleProductsRetry();
    }
  }

  private attachProductsDeltaListener() {
    if (this.productsListenerUnsubscribe) return;

    const epoch = ++this.productsListenerEpoch;
    const productsQuery = query(
      collection(db, 'products'),
      where('updatedAt', '>', Timestamp.fromMillis(this.lastProductsSyncMs))
    );

    this.productsListenerUnsubscribe = onSnapshot(
      productsQuery,
      { includeMetadataChanges: true },
      snapshot => {
        if (epoch !== this.productsListenerEpoch) return;
        void this.applyProductsDelta(snapshot, epoch);
      },
      error => {
        if (epoch !== this.productsListenerEpoch) return;
        console.error('Error en el canal incremental de productos', error);
        this.stopProductsListenerOnly();
        this.scheduleProductsRetry();
      }
    );
  }

  private async applyProductsDelta(snapshot: QuerySnapshot<DocumentData>, epoch: number) {
    if (snapshot.empty) return;

    let maxUpdatedAt = this.lastProductsSyncMs;
    const upserts: CachedProduct[] = [];
    const deletedIds: string[] = [];

    snapshot.docChanges().forEach(change => {
      const data = change.doc.data({ serverTimestamps: 'estimate' });
      const shouldDelete = change.type === 'removed' || data['deleted'] === true;

      if (shouldDelete) {
        this.productsById.delete(change.doc.id);
        deletedIds.push(change.doc.id);
      } else {
        this.upsertCachedProduct(change.doc.id, data);
        const cachedProduct = this.productsById.get(change.doc.id);
        if (cachedProduct) upserts.push(cachedProduct);
      }

      maxUpdatedAt = Math.max(maxUpdatedAt, this.toMillis(data['updatedAt']));
    });

    this.emitProducts();

    // Los eventos locales mantienen la interfaz instantánea, pero el cursor solo
    // avanza cuando Firestore confirma los timestamps del servidor.
    if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;

    this.lastProductsSyncMs = maxUpdatedAt;
    await Promise.all([
      this.indexedCache.applyChanges('products', upserts, deletedIds),
      this.indexedCache.setMeta(this.productsCursorKey, this.lastProductsSyncMs)
    ]);
    if (epoch === this.productsListenerEpoch) this.scheduleProductsRebase();
  }

  private scheduleProductsRebase() {
    if (this.productsRebaseTimer) clearTimeout(this.productsRebaseTimer);
    this.productsRebaseTimer = setTimeout(() => {
      this.stopProductsListenerOnly();
      this.attachProductsDeltaListener();
    }, 750);
  }

  private scheduleProductsRetry() {
    if (this.productsRetryTimer) clearTimeout(this.productsRetryTimer);
    this.productsRetryTimer = setTimeout(() => {
      this.productsRetryTimer = null;
      if (this.productsListenerUnsubscribe || this.productsListenerInitializing) return;
      if (this.lastProductsSyncMs > 0) this.attachProductsDeltaListener();
      else this.initProductsListener();
    }, 15000);
  }

  private stopProductsListenerOnly() {
    this.productsListenerEpoch++;
    if (this.productsListenerUnsubscribe) {
      this.productsListenerUnsubscribe();
      this.productsListenerUnsubscribe = null;
    }
  }

  private upsertCachedProduct(id: string, data: DocumentData) {
    if (data['deleted'] === true) {
      this.productsById.delete(id);
      return;
    }

    const { updatedAt, deleted, ...productData } = data;
    this.productsById.set(id, { id, ...productData } as CachedProduct);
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

  getProductsCurrentValue(): Product[] {
    return this.productsSubject.getValue();
  }

  disconnectProductsListener() {
    this.stopProductsListenerOnly();
    if (this.productsRebaseTimer) clearTimeout(this.productsRebaseTimer);
    if (this.productsRetryTimer) clearTimeout(this.productsRetryTimer);
    this.productsRebaseTimer = null;
    this.productsRetryTimer = null;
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

  async createManagedUser(data: { name: string; email: string; password: string; role: UserRole }): Promise<User> {
    await this.assertUserManagementAccess();

    const secondaryApp = initializeApp(
      environment.firebaseConfig,
      `admin-user-creation-${Date.now()}-${Math.random().toString(36).slice(2)}`
    );
    const secondaryAuth = getAuth(secondaryApp);

    try {
      const credential = await createUserWithEmailAndPassword(secondaryAuth, data.email.trim(), data.password);
      await updateProfile(credential.user, { displayName: data.name.trim() });

      const profile: User = {
        uid: credential.user.uid,
        email: data.email.trim().toLowerCase(),
        name: data.name.trim(),
        role: data.role
      };

      try {
        await setDoc(doc(db, `users/${profile.uid}`), profile);
      } catch (error) {
        await deleteUser(credential.user).catch(() => undefined);
        throw error;
      }

      return profile;
    } finally {
      await secondaryAuth.signOut().catch(() => undefined);
      await deleteApp(secondaryApp).catch(() => undefined);
    }
  }

  async getManagedUsers() {
    await this.assertUserManagementAccess();
    return getDocsFromServer(collection(db, 'users'));
  }

  async updateManagedUserRole(documentId: string, role: UserRole): Promise<void> {
    await this.assertUserManagementAccess();
    if (!['admin', 'backoffice', 'movilizador'].includes(role)) {
      throw new Error('Rol de usuario inválido.');
    }
    await updateDoc(doc(db, `users/${documentId}`), { role });
  }

  private async assertUserManagementAccess(): Promise<void> {
    const currentAuthUser = auth.currentUser;
    const storedUser = this.utilsSvc.getFromLocalStorage('user') as User | null;
    if (!currentAuthUser || storedUser?.uid !== currentAuthUser.uid || storedUser.role !== 'admin') {
      throw new Error('Solo un administrador puede gestionar usuarios.');
    }

    const profile = await getDocFromServer(doc(db, `users/${currentAuthUser.uid}`));
    if (!profile.exists() || profile.data()?.['role'] !== 'admin') {
      throw new Error('Solo un administrador puede gestionar usuarios.');
    }
  }

  async signOut(): Promise<void> {
    this.disconnectProductsListener();
    await auth.signOut();
    localStorage.removeItem('user');
    await this.utilsSvc.routerLink('/auth');
  }

  // =========== Base de Datos (Firestore Nativo) ===========

  getCollectionRealTime(path: string, callback: (snapshot: any) => void, errorCallback: (error: any) => void) {
    return onSnapshot(collection(db, path), callback, errorCallback);
  }

  getRecentMovementsRealTime(since: number, callback: (snapshot: any) => void, errorCallback: (error: any) => void) {
    this.movementSubscribers.set(callback, { since, errorCallback });
    this.emitMovementSubscriber(callback, since);

    if (!this.movementsListenerUnsubscribe && !this.movementsListenerInitializing) {
      this.movementsListenerInitializing = true;
      void this.startMovementsSync();
    }

    return () => {
      this.movementSubscribers.delete(callback);
      if (this.movementSubscribers.size === 0) this.stopMovementsSync();
    };
  }

  private async startMovementsSync() {
    try {
      const [cachedMovements, savedCursor] = await Promise.all([
        this.indexedCache.getAll<any>('movements'),
        this.indexedCache.getMeta<number>(this.movementsCursorKey)
      ]);

      this.movementsById.clear();
      cachedMovements.forEach(movement => {
        const normalized = this.normalizeMovement(movement.id, movement);
        this.movementsById.set(normalized.id, normalized);
      });
      this.lastMovementsSyncMs = savedCursor || 0;

      if (this.lastMovementsSyncMs === 0) {
        const initialQuery = query(
          collection(db, 'movements'),
          orderBy('date', 'desc'),
          limit(this.dashboardMovementsLimit)
        );
        const initialSnapshot = await getDocsFromServer(initialQuery);
        let maxDate = 0;

        this.movementsById.clear();
        initialSnapshot.docs.forEach(movementDoc => {
          const movement = this.normalizeMovement(movementDoc.id, movementDoc.data());
          this.movementsById.set(movement.id, movement);
          maxDate = Math.max(maxDate, movement.date);
        });

        this.lastMovementsSyncMs = maxDate || Date.now();
        await Promise.all([
          this.indexedCache.replaceAll('movements', this.getCachedMovements()),
          this.indexedCache.setMeta(this.movementsCursorKey, this.lastMovementsSyncMs)
        ]);
      }

      this.emitAllMovementSubscribers();
      this.movementsListenerInitializing = false;
      if (this.movementSubscribers.size > 0) this.attachMovementsDeltaListener();
    } catch (error) {
      this.movementsListenerInitializing = false;
      console.error('No se pudo iniciar la caché incremental de movimientos', error);
      this.notifyMovementErrors(error);
      this.scheduleMovementsRetry();
    }
  }

  private attachMovementsDeltaListener() {
    if (this.movementsListenerUnsubscribe || this.movementSubscribers.size === 0) return;

    const epoch = ++this.movementsListenerEpoch;
    const movementsQuery = query(
      collection(db, 'movements'),
      where('date', '>', this.lastMovementsSyncMs),
      orderBy('date', 'asc')
    );

    this.movementsListenerUnsubscribe = onSnapshot(
      movementsQuery,
      { includeMetadataChanges: true },
      snapshot => {
        if (epoch !== this.movementsListenerEpoch) return;
        void this.applyMovementsDelta(snapshot, epoch);
      },
      error => {
        if (epoch !== this.movementsListenerEpoch) return;
        console.error('Error en el canal incremental de movimientos', error);
        this.stopMovementsListenerOnly();
        this.notifyMovementErrors(error);
        this.scheduleMovementsRetry();
      }
    );
  }

  private async applyMovementsDelta(snapshot: QuerySnapshot<DocumentData>, epoch: number) {
    if (snapshot.empty) return;

    let maxDate = this.lastMovementsSyncMs;
    snapshot.docChanges().forEach(change => {
      if (change.type === 'removed') {
        this.movementsById.delete(change.doc.id);
        return;
      }

      const movement = this.normalizeMovement(
        change.doc.id,
        change.doc.data({ serverTimestamps: 'estimate' })
      );
      this.movementsById.set(movement.id, movement);
      maxDate = Math.max(maxDate, movement.date);
    });

    this.trimMovementCache();
    this.emitAllMovementSubscribers();

    if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;

    this.lastMovementsSyncMs = maxDate;
    await Promise.all([
      this.indexedCache.replaceAll('movements', this.getCachedMovements()),
      this.indexedCache.setMeta(this.movementsCursorKey, this.lastMovementsSyncMs)
    ]);
    if (epoch === this.movementsListenerEpoch && this.movementSubscribers.size > 0) {
      this.scheduleMovementsRebase();
    }
  }

  private normalizeMovement(id: string, data: any): any {
    const date = this.movementDateMillis(data?.date);
    return { ...data, id, date };
  }

  private movementDateMillis(value: unknown): number {
    if (typeof value === 'number') return value;
    if (value instanceof Date) return value.getTime();
    if (value instanceof Timestamp) return value.toMillis();
    if (value && typeof value === 'object' && 'seconds' in value) {
      return Number((value as { seconds: number }).seconds) * 1000;
    }
    if (typeof value === 'string') return Date.parse(value) || 0;
    return 0;
  }

  private getCachedMovements(): any[] {
    return Array.from(this.movementsById.values())
      .sort((a, b) => b.date - a.date)
      .slice(0, this.dashboardMovementsLimit);
  }

  private trimMovementCache() {
    const retainedIds = new Set(this.getCachedMovements().map(movement => movement.id));
    this.movementsById.forEach((_movement, id) => {
      if (!retainedIds.has(id)) this.movementsById.delete(id);
    });
  }

  private emitMovementSubscriber(callback: (snapshot: any) => void, since: number) {
    const docs = this.getCachedMovements()
      .filter(movement => movement.date >= since)
      .map(movement => ({
        id: movement.id,
        data: () => {
          const { id, ...data } = movement;
          return data;
        }
      }));
    callback({ docs, empty: docs.length === 0, size: docs.length });
  }

  private emitAllMovementSubscribers() {
    this.movementSubscribers.forEach((subscriber, callback) => {
      this.emitMovementSubscriber(callback, subscriber.since);
    });
  }

  private notifyMovementErrors(error: any) {
    this.movementSubscribers.forEach(subscriber => subscriber.errorCallback(error));
  }

  private scheduleMovementsRebase() {
    if (this.movementsRebaseTimer) clearTimeout(this.movementsRebaseTimer);
    this.movementsRebaseTimer = setTimeout(() => {
      this.stopMovementsListenerOnly();
      this.attachMovementsDeltaListener();
    }, 750);
  }

  private scheduleMovementsRetry() {
    if (this.movementsRetryTimer) clearTimeout(this.movementsRetryTimer);
    this.movementsRetryTimer = setTimeout(() => {
      this.movementsRetryTimer = null;
      if (this.movementSubscribers.size === 0 || this.movementsListenerUnsubscribe) return;
      if (this.lastMovementsSyncMs > 0) this.attachMovementsDeltaListener();
      else if (!this.movementsListenerInitializing) {
        this.movementsListenerInitializing = true;
        void this.startMovementsSync();
      }
    }, 15000);
  }

  private stopMovementsListenerOnly() {
    this.movementsListenerEpoch++;
    if (this.movementsListenerUnsubscribe) {
      this.movementsListenerUnsubscribe();
      this.movementsListenerUnsubscribe = null;
    }
  }

  private stopMovementsSync() {
    this.stopMovementsListenerOnly();
    if (this.movementsRebaseTimer) clearTimeout(this.movementsRebaseTimer);
    if (this.movementsRetryTimer) clearTimeout(this.movementsRetryTimer);
    this.movementsRebaseTimer = null;
    this.movementsRetryTimer = null;
    this.movementsListenerInitializing = false;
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
