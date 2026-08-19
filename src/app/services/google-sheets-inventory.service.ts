import { Injectable, inject } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import { Product } from 'src/app/models/product.model';
import { FirebaseService } from './firebase';
import { GOOGLE_SHEETS_HTTP_OPTIONS, GOOGLE_SHEETS_WEB_APP_URL } from './google-sheets.config';

@Injectable({ providedIn: 'root' })
export class GoogleSheetsInventoryService {
  private readonly GOOGLE_URL = GOOGLE_SHEETS_WEB_APP_URL;
  private readonly CACHE_KEY = 'darkstore_inventory_cache_v3';
  private readonly CACHE_MAX_AGE_MS = 12 * 60 * 60 * 1000;
  private readonly REFRESH_AFTER_MS = 60 * 1000;
  private readonly inventorySubject = new BehaviorSubject<Product[]>([]);
  private loadingPromise: Promise<Product[]> | null = null;
  private firebaseMetadataPromise: Promise<void> | null = null;
  private deleteCapabilityPromise: Promise<boolean> | null = null;
  private lastSuccessfulLoadAt = 0;
  private firebaseSvc = inject(FirebaseService);

  readonly inventory$ = this.inventorySubject.asObservable();

  constructor() {
    this.restoreLocalCache();
  }

  getCurrentValue(): Product[] {
    return this.inventorySubject.getValue();
  }

  loadInventory(forceRefresh = false): Promise<Product[]> {
    const currentInventory = this.getCurrentValue();
    if (!forceRefresh && currentInventory.length > 0) {
      if (Date.now() - this.lastSuccessfulLoadAt > this.REFRESH_AFTER_MS) {
        this.refreshInBackground();
      }
      return Promise.resolve(currentInventory);
    }
    if (this.loadingPromise) return this.loadingPromise;

    this.loadingPromise = this.fetchInventory().finally(() => {
      this.loadingPromise = null;
    });
    return this.loadingPromise;
  }

  /** Actualiza sin bloquear la vista ni mostrar errores por una caída temporal. */
  refreshInBackground(forceRefresh = false): void {
    if (this.loadingPromise) return;
    if (!forceRefresh && this.getCurrentValue().length > 0 &&
      Date.now() - this.lastSuccessfulLoadAt <= this.REFRESH_AFTER_MS) return;
    this.loadingPromise = this.fetchInventory()
      .catch(error => {
        console.warn('No se pudo actualizar el inventario en segundo plano', error);
        return this.getCurrentValue();
      })
      .finally(() => {
        this.loadingPromise = null;
      });
  }

  async postMovement(movement: Record<string, unknown>): Promise<void> {
    const { CapacitorHttp } = await import('@capacitor/core');
    const response = await CapacitorHttp.post({
      url: this.GOOGLE_URL,
      headers: { 'Content-Type': 'application/json' },
      data: movement
    });
    this.assertSuccessfulResponse(response, 'movimiento de inventario');

    const responseData = this.parseResponseData(response.data);
    if (responseData?.success === false) {
      throw new Error(responseData.message || 'Google Sheets rechazó el movimiento de inventario.');
    }

    const sap = this.normalizeSap(movement['sap']);
    const newStock = Number(movement['newStock']);
    if (sap && Number.isFinite(newStock)) this.updateLocalStock(sap, newStock);
  }

  async syncProduct(product: Partial<Product>): Promise<void> {
    const { CapacitorHttp } = await import('@capacitor/core');
    const response = await CapacitorHttp.post({
      url: this.GOOGLE_URL,
      headers: { 'Content-Type': 'application/json' },
      data: {
        action: 'sync_product',
        sap: product.sap,
        name: product.name,
        ean: product.ean,
        dun14: product.dun14 || '-',
        location: product.location,
        stock: Number(product.stock || 0),
        unitsPerBox: Number(product.unitsPerBox || 1)
      }
    });
    this.assertSuccessfulResponse(response, 'sincronización del producto');

    const responseData = this.parseResponseData(response.data);
    if (responseData?.success === false) {
      throw new Error(responseData.message || 'Google Sheets rechazó la sincronización del producto.');
    }
  }

  async deleteProduct(product: Pick<Product, 'sap' | 'ean'>): Promise<number> {
    const sap = this.normalizeSap(product.sap);
    if (!sap) throw new Error('El producto no tiene un SAP válido para eliminarlo.');

    const canDelete = await this.supportsProductDeletion();
    if (!canDelete) {
      throw new Error('El Apps Script publicado aún no incluye el borrado de productos. Actualiza y vuelve a implementar el script de Google Sheets.');
    }

    const { CapacitorHttp } = await import('@capacitor/core');
    const response = await CapacitorHttp.post({
      url: this.GOOGLE_URL,
      headers: { 'Content-Type': 'application/json' },
      data: {
        action: 'delete_product',
        sap,
        ean: product.ean || ''
      }
    });
    this.assertSuccessfulResponse(response, 'eliminación del producto');

    const responseData = this.parseResponseData(response.data);
    if (responseData?.success !== true || responseData?.origin !== 'product_delete') {
      throw new Error(responseData?.message || 'Google Sheets no confirmó la eliminación del producto.');
    }

    const deletedRows = Number(responseData.deletedRows || 0);
    if (!Number.isFinite(deletedRows) || deletedRows < 1) {
      throw new Error(`No se encontró el SAP ${sap} en la hoja products.`);
    }

    const updatedInventory = this.getCurrentValue()
      .filter(item => this.normalizeSap(item.sap) !== sap);
    this.lastSuccessfulLoadAt = Date.now();
    this.inventorySubject.next(updatedInventory);
    this.persistLocalCache(updatedInventory);
    return deletedRows;
  }

  updateLocalStock(sapValue: unknown, stock: number): void {
    const sap = this.normalizeSap(sapValue);
    if (!sap || !Number.isFinite(stock)) return;

    const updatedInventory = this.getCurrentValue().map(product =>
      this.normalizeSap(product.sap) === sap ? { ...product, stock } : product
    );
    this.inventorySubject.next(updatedInventory);
    this.persistLocalCache(updatedInventory);
  }

  private async fetchInventory(): Promise<Product[]> {
    const { CapacitorHttp } = await import('@capacitor/core');
    // El factor por caja se completa desde Firebase en segundo plano. Nunca debe
    // retrasar la lectura del stock, cuya fuente autoritativa es Google Sheets.
    this.refreshUnitsPerBoxFromFirebase();
    const response = await CapacitorHttp.get({
      url: `${this.GOOGLE_URL}?action=getInventory`,
      ...GOOGLE_SHEETS_HTTP_OPTIONS
    });
    this.assertSuccessfulResponse(response, 'inventario');

    const responseData = this.parseResponseData(response.data);
    const sheetInventory = Array.isArray(responseData)
      ? responseData
      : Array.isArray(responseData?.inventory)
        ? responseData.inventory
        : Array.isArray(responseData?.data)
          ? responseData.data
          : null;
    if (!sheetInventory) {
      throw new Error('Google Sheets no devolvió un inventario válido.');
    }

    const firebaseBySap = new Map(
      this.firebaseSvc.getProductsCurrentValue()
        .map(product => [this.normalizeSap(product.sap), product] as const)
        .filter(([sap]) => Boolean(sap))
    );
    const cachedBySap = new Map(
      this.getCurrentValue()
        .map(product => [this.normalizeSap(product.sap), product] as const)
        .filter(([sap]) => Boolean(sap))
    );
    const productsBySap = new Map<string, Product>();

    sheetInventory.forEach((item: any) => {
      const sap = this.normalizeSap(this.readValue(item, ['sap', 'articulo', 'codigoSap', 'codigo_sap']));
      if (!sap) return;

      const firebaseProduct = firebaseBySap.get(sap);
      const cachedProduct = cachedBySap.get(sap);
      const stock = this.toNumber(this.readValue(item, ['stock', 'existencia', 'cantidad']), 0);
      const firebaseUnitsPerBox = this.toPositiveNumber(firebaseProduct?.unitsPerBox, 0);
      const cachedUnitsPerBox = this.toPositiveNumber(cachedProduct?.unitsPerBox, 0);
      const sheetUnitsPerBox = this.toPositiveNumber(this.readValue(item, [
        'unitsPerBox', 'units_per_box', 'unidadesPorCaja', 'unidades_por_caja', 'factorCaja'
      ]), 0);

      productsBySap.set(sap, {
        id: firebaseProduct?.id,
        name: String(this.readValue(item, [
          'name', 'nombre', 'productName', 'producto', 'descripcion', 'textoBreve'
        ]) || firebaseProduct?.name || `SAP ${sap}`).trim(),
        sap,
        ean: this.normalizeBarcode(this.readValue(item, ['ean', 'codigoEan']) || firebaseProduct?.ean),
        dun14: this.normalizeBarcode(this.readValue(item, ['dun14', 'dun_14', 'codigoDun14']) || firebaseProduct?.dun14),
        location: this.normalizeLocation(this.readValue(item, ['location', 'ubicacion', 'rack'])),
        stock,
        unitsPerBox: firebaseUnitsPerBox || sheetUnitsPerBox || cachedUnitsPerBox || 1,
        category: String(this.readValue(item, ['category', 'categoria']) || firebaseProduct?.category || 'seco').toLowerCase().trim()
      });
    });

    const inventory = Array.from(productsBySap.values());
    this.lastSuccessfulLoadAt = Date.now();
    this.inventorySubject.next(inventory);
    this.persistLocalCache(inventory);
    return inventory;
  }

  private supportsProductDeletion(): Promise<boolean> {
    if (this.deleteCapabilityPromise) return this.deleteCapabilityPromise;

    this.deleteCapabilityPromise = import('@capacitor/core')
      .then(({ CapacitorHttp }) => CapacitorHttp.get({
        url: `${this.GOOGLE_URL}?action=getCapabilities`,
        ...GOOGLE_SHEETS_HTTP_OPTIONS
      }))
      .then(response => {
        this.assertSuccessfulResponse(response, 'verificación del servicio de inventario');
        const data = this.parseResponseData(response.data);
        return data?.success === true && data?.features?.deleteProduct === true;
      })
      .catch(error => {
        console.warn('No se pudo comprobar el borrado de productos en Apps Script', error);
        return false;
      })
      .finally(() => {
        this.deleteCapabilityPromise = null;
      });

    return this.deleteCapabilityPromise;
  }

  private refreshUnitsPerBoxFromFirebase(): void {
    if (this.firebaseMetadataPromise) return;
    this.firebaseMetadataPromise = this.firebaseSvc.initProductsListener()
      .then(() => {
        const factorBySap = new Map(
          this.firebaseSvc.getProductsCurrentValue()
            .map(product => [this.normalizeSap(product.sap), this.toPositiveNumber(product.unitsPerBox, 0)] as const)
            .filter(([sap, factor]) => Boolean(sap) && factor > 0)
        );
        if (factorBySap.size === 0) return;

        let changed = false;
        const enrichedInventory = this.getCurrentValue().map(product => {
          const factor = factorBySap.get(this.normalizeSap(product.sap));
          if (!factor || factor === Number(product.unitsPerBox || 0)) return product;
          changed = true;
          return { ...product, unitsPerBox: factor };
        });
        if (changed) {
          this.inventorySubject.next(enrichedInventory);
          this.persistLocalCache(enrichedInventory);
        }
      })
      .catch(error => console.warn('No se pudieron actualizar los factores por caja', error))
      .finally(() => {
        this.firebaseMetadataPromise = null;
      });
  }

  private restoreLocalCache(): void {
    try {
      const cached = JSON.parse(localStorage.getItem(this.CACHE_KEY) || 'null');
      const savedAt = Number(cached?.savedAt || 0);
      const products = Array.isArray(cached?.products) ? cached.products as Product[] : [];
      if (products.length === 0 || Date.now() - savedAt > this.CACHE_MAX_AGE_MS) return;
      this.lastSuccessfulLoadAt = savedAt;
      this.inventorySubject.next(products);
      this.refreshUnitsPerBoxFromFirebase();
    } catch (error) {
      console.warn('Se descartó la caché local de inventario', error);
      localStorage.removeItem(this.CACHE_KEY);
    }
  }

  private persistLocalCache(products: Product[]): void {
    try {
      localStorage.setItem(this.CACHE_KEY, JSON.stringify({
        savedAt: this.lastSuccessfulLoadAt || Date.now(),
        products
      }));
    } catch (error) {
      console.warn('No se pudo conservar la caché local de inventario', error);
    }
  }

  private readValue(item: any, aliases: string[]): any {
    if (!item || typeof item !== 'object') return '';
    const normalizedAliases = new Set(aliases.map(alias => this.normalizeHeader(alias)));
    const matchingKey = Object.keys(item).find(key => normalizedAliases.has(this.normalizeHeader(key)));
    return matchingKey ? item[matchingKey] : '';
  }

  private normalizeHeader(value: unknown): string {
    return String(value ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9]/g, '')
      .toLowerCase();
  }

  private normalizeSap(value: unknown): string {
    return String(value ?? '').trim().toUpperCase().replace(/\.0+$/, '').replace(/^0+(?=\d)/, '');
  }

  private normalizeBarcode(value: unknown): string {
    const barcode = String(value ?? '').trim().replace(/\.0+$/, '').replace(/\s+/g, '');
    return barcode || '-';
  }

  private normalizeLocation(value: unknown): string {
    return String(value ?? '').trim().toUpperCase().replace(/\s+/g, '');
  }

  private toNumber(value: unknown, fallback: number): number {
    const normalized = typeof value === 'string' ? value.replace(',', '.').trim() : value;
    const numberValue = Number(normalized);
    return Number.isFinite(numberValue) ? numberValue : fallback;
  }

  private toPositiveNumber(value: unknown, fallback: number): number {
    const numberValue = this.toNumber(value, fallback);
    return numberValue > 0 ? numberValue : fallback;
  }

  private parseResponseData(data: any): any {
    if (typeof data !== 'string') return data;
    const trimmedData = data.trim();
    if (!trimmedData) return null;
    try {
      return JSON.parse(trimmedData);
    } catch {
      return data;
    }
  }

  private assertSuccessfulResponse(response: { status: number }, operation: string): void {
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`No se pudo completar ${operation} en Google Sheets (HTTP ${response.status}).`);
    }
  }
}
