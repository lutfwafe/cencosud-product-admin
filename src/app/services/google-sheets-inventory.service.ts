import { Injectable, inject } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import { Product } from 'src/app/models/product.model';
import { FirebaseService } from './firebase';

@Injectable({ providedIn: 'root' })
export class GoogleSheetsInventoryService {
  private readonly GOOGLE_URL = 'https://script.google.com/macros/s/AKfycbyWD_z8xRMH2VLctObdsL7SMYHDmSnyNC1jzCnPwmXoyTCXMqbU-DuPZvxxAzPPSDeh/exec';
  private readonly inventorySubject = new BehaviorSubject<Product[]>([]);
  private loadingPromise: Promise<Product[]> | null = null;
  private firebaseSvc = inject(FirebaseService);

  readonly inventory$ = this.inventorySubject.asObservable();

  getCurrentValue(): Product[] {
    return this.inventorySubject.getValue();
  }

  loadInventory(forceRefresh = false): Promise<Product[]> {
    const currentInventory = this.getCurrentValue();
    if (!forceRefresh && currentInventory.length > 0) {
      return Promise.resolve(currentInventory);
    }
    if (this.loadingPromise) return this.loadingPromise;

    this.loadingPromise = this.fetchInventory().finally(() => {
      this.loadingPromise = null;
    });
    return this.loadingPromise;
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

  updateLocalStock(sapValue: unknown, stock: number): void {
    const sap = this.normalizeSap(sapValue);
    if (!sap || !Number.isFinite(stock)) return;

    const updatedInventory = this.getCurrentValue().map(product =>
      this.normalizeSap(product.sap) === sap ? { ...product, stock } : product
    );
    this.inventorySubject.next(updatedInventory);
  }

  private async fetchInventory(): Promise<Product[]> {
    const { CapacitorHttp } = await import('@capacitor/core');
    const [, response] = await Promise.all([
      this.firebaseSvc.initProductsListener(),
      CapacitorHttp.get({ url: `${this.GOOGLE_URL}?action=getInventory` })
    ]);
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
    const productsBySap = new Map<string, Product>();

    sheetInventory.forEach((item: any) => {
      const sap = this.normalizeSap(this.readValue(item, ['sap', 'articulo', 'codigoSap', 'codigo_sap']));
      if (!sap) return;

      const firebaseProduct = firebaseBySap.get(sap);
      const stock = this.toNumber(this.readValue(item, ['stock', 'existencia', 'cantidad']), 0);
      const firebaseUnitsPerBox = this.toPositiveNumber(firebaseProduct?.unitsPerBox, 0);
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
        unitsPerBox: firebaseUnitsPerBox || sheetUnitsPerBox || 1,
        category: String(this.readValue(item, ['category', 'categoria']) || firebaseProduct?.category || 'seco').toLowerCase().trim()
      });
    });

    const inventory = Array.from(productsBySap.values());
    this.inventorySubject.next(inventory);
    return inventory;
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
