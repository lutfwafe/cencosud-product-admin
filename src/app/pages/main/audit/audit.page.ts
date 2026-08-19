import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { IonicModule } from '@ionic/angular';
import { SharedModule } from 'src/app/shared/shared-module';
import { Utils } from 'src/app/services/utils';
import { Product } from 'src/app/models/product.model';
import { addIcons } from 'ionicons';
import {
  clipboardOutline, checkmarkDoneCircleOutline, layersOutline,
  saveOutline, scanOutline, cubeOutline, refreshOutline, cloudOfflineOutline, storefrontOutline
} from 'ionicons/icons';
import { NavScrollService } from 'src/app/services/nav-scroll.service';
import { GoogleSheetsInventoryService } from 'src/app/services/google-sheets-inventory.service';
import { GoogleSheetsDarkStoreStockService } from 'src/app/services/google-sheets-darkstore-stock.service';
import { GOOGLE_SHEETS_WEB_APP_URL } from 'src/app/services/google-sheets.config';

type AuditProduct = Product & { id: string };

@Component({
  selector: 'app-audit',
  templateUrl: './audit.page.html',
  standalone: true,
  imports: [IonicModule, CommonModule, FormsModule, SharedModule]
})
export class AuditPage {
  utilsSvc = inject(Utils);
  private inventorySvc = inject(GoogleSheetsInventoryService);
  private darkStoreStockSvc = inject(GoogleSheetsDarkStoreStockService);
  private navScrollSvc = inject(NavScrollService);
  private lastScrollTop = 0;
  private scrollDownStartTop = 0;

  readonly GOOGLE_URL = GOOGLE_SHEETS_WEB_APP_URL;

  rackList: string[] = [];
  selectedRack: string = '';
  allProducts: AuditProduct[] = [];
  productsInRack: AuditProduct[] = [];

  physicalCounts: { [productId: string]: number | null } = {};
  auditModes: { [productId: string]: 'units' | 'boxes' } = {};

  loading: boolean = false;
  isSyncing: boolean = false;
  loadError: string = '';
  darkStoreStockDate: string = '';
  darkStoreStockUnavailable: boolean = false;
  private syncingProductIds = new Set<string>();
  private loadingRequest = false;

  constructor() {
    addIcons({
      clipboardOutline, checkmarkDoneCircleOutline, layersOutline,
      saveOutline, scanOutline, cubeOutline, refreshOutline, cloudOfflineOutline, storefrontOutline
    });
  }

  ionViewWillEnter() {
    this.resetBottomNav();
    void this.loadAuditData();
  }

  ionViewWillLeave() {
    this.resetBottomNav();
  }

  onContentScroll(event: any) {
    const scrollTop = Math.max(0, Number(event.detail?.scrollTop) || 0);

    if (scrollTop <= 0) {
      this.navScrollSvc.setNavVisible(true);
      this.scrollDownStartTop = 0;
    } else if (scrollTop < this.lastScrollTop) {
      this.navScrollSvc.setNavVisible(true);
      this.scrollDownStartTop = scrollTop;
    } else if (scrollTop > this.lastScrollTop && scrollTop - this.scrollDownStartTop > 30) {
      this.navScrollSvc.setNavVisible(false);
    }

    this.lastScrollTop = scrollTop;
  }

  async loadAuditData(forceRefresh = false): Promise<void> {
    if (this.loadingRequest) return;
    this.loadingRequest = true;
    this.loading = this.rackList.length === 0 || this.inventorySvc.getCurrentValue().length === 0;
    this.loadError = '';
    this.darkStoreStockUnavailable = false;

    try {
      const { CapacitorHttp } = await import('@capacitor/core');
      const slotsRequest = !forceRefresh && this.rackList.length > 0
        ? Promise.resolve(null)
        : CapacitorHttp.get({ url: `${this.GOOGLE_URL}?action=getSlots` });
      const [slotsResponse, inventoryProducts] = await Promise.all([
        slotsRequest,
        this.inventorySvc.loadInventory(forceRefresh)
      ]);

      if (slotsResponse) {
        this.assertSuccessfulResponse(slotsResponse, 'ubicaciones');
        const slotsData = this.parseResponseData(slotsResponse.data);
        if (!Array.isArray(slotsData)) {
          throw new Error('La hoja slots no devolvió una lista válida.');
        }

        const sheetRacks = slotsData
          .map(item => this.readSheetValue(item, ['location', 'ubicacion', 'rack']))
          .map(value => this.normalizeLocation(value))
          .filter(Boolean);
        this.rackList = Array.from(new Set(sheetRacks))
          .sort((a, b) => a.localeCompare(b, 'es', { numeric: true, sensitivity: 'base' }));
      }

      const darkStoreBatch = this.darkStoreStockSvc.getCurrentBatch();
      this.darkStoreStockDate = darkStoreBatch?.snapshotDate || '';
      const productsWithDarkStoreStock = this.darkStoreStockSvc.enrichProducts(inventoryProducts, darkStoreBatch);
      this.allProducts = productsWithDarkStoreStock
        .filter(product => Boolean(this.normalizeSap(product.sap)) && Boolean(this.normalizeLocation(product.location)))
        .map((product, index) => ({
          ...product,
          id: product.id || `sheet:${this.normalizeSap(product.sap)}:${this.normalizeLocation(product.location)}:${index}`
        }));

      if (this.rackList.length === 0) {
        throw new Error('La hoja slots no contiene ubicaciones.');
      }
      if (this.selectedRack && !this.rackList.includes(this.normalizeLocation(this.selectedRack))) {
        this.selectedRack = '';
      }
      this.filterByRack();

      void this.darkStoreStockSvc.loadLatest(false).then(batch => {
        this.darkStoreStockUnavailable = false;
        this.darkStoreStockDate = batch?.snapshotDate || '';
        this.allProducts = this.darkStoreStockSvc.enrichProducts(this.allProducts, batch) as AuditProduct[];
        this.filterByRack();
      }).catch(error => {
        console.warn('No se pudo cargar la referencia de stock DarkStore en Auditoría', error);
        this.darkStoreStockUnavailable = true;
      });
    } catch (error: any) {
      console.error('No se pudo cargar Auditoría desde Google Sheets', error);
      this.rackList = [];
      this.allProducts = [];
      this.productsInRack = [];
      this.loadError = error?.message || 'No se pudo leer Google Sheets.';
      this.utilsSvc.presentToast({
        message: this.loadError,
        color: 'danger', duration: 4500, position: 'middle'
      });
    } finally {
      this.loading = false;
      this.loadingRequest = false;
    }
  }

  filterByRack() {
    if (!this.selectedRack) {
      this.productsInRack = [];
      return;
    }

    const searchRack = this.normalizeLocation(this.selectedRack);
    this.productsInRack = this.allProducts
      .filter(product => this.normalizeLocation(product.location) === searchRack)
      .sort((a, b) =>
        (a.name || '').localeCompare(b.name || '', 'es', { sensitivity: 'base' }) ||
        String(a.sap || '').localeCompare(String(b.sap || ''), 'es', { numeric: true })
      );

    this.productsInRack.forEach(product => {
      if (this.physicalCounts[product.id] === undefined) {
        this.physicalCounts[product.id] = null;
        this.auditModes[product.id] = 'units';
      }
    });
  }

  getEquivalentUnits(product: AuditProduct): number | null {
    const count = this.physicalCounts[product.id];
    if (count === null || count === undefined || (count as any) === '') return null;

    const numericCount = Number(count);
    if (!Number.isFinite(numericCount) || numericCount < 0) return null;
    return this.auditModes[product.id] === 'boxes'
      ? numericCount * this.getUnitsPerBox(product)
      : numericCount;
  }

  isProductSyncing(product: AuditProduct): boolean {
    return this.syncingProductIds.has(product.id);
  }

  trackByProduct(_index: number, product: AuditProduct): string {
    return product.id;
  }

  formatSnapshotDate(value: string | undefined): string {
    const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return match ? `${match[3]}/${match[2]}/${match[1]}` : 'Sin carga';
  }

  async confirmAudit(product: AuditProduct) {
    if (this.syncingProductIds.has(product.id)) return;

    const finalPhysCount = this.getEquivalentUnits(product);
    if (finalPhysCount === null || finalPhysCount < 0) {
      this.utilsSvc.presentToast({
        message: 'Ingresa una cantidad física válida',
        color: 'warning', duration: 2000, position: 'middle'
      });
      return;
    }

    const currentStock = Number(product.stock || 0);
    const diff = finalPhysCount - currentStock;
    if (diff === 0) {
      this.utilsSvc.presentToast({
        message: '✅ Stock de acopio cuadrado. Sin diferencias.',
        color: 'success', duration: 2000, position: 'middle'
      });
      this.physicalCounts[product.id] = null;
      return;
    }

    const isPositive = diff > 0;
    const amount = Math.abs(diff);
    const user = this.utilsSvc.getFromLocalStorage('user');
    const movement = {
      date: Date.now(),
      type: isPositive ? 'ajuste_positivo' : 'ajuste_negativo',
      productName: product.name,
      sap: product.sap,
      ean: product.ean || '-',
      dun14: product.dun14 || '-',
      amount,
      operatorMode: this.auditModes[product.id],
      newStock: finalPhysCount,
      userName: user?.name || user?.email || 'Auditor',
      location: product.location || '-',
      source: 'audit-google-sheets'
    };

    this.setProductSyncing(product.id, true);
    try {
      await this.inventorySvc.postMovement(movement);

      this.applyLocalStock(product.id, finalPhysCount);
      this.physicalCounts[product.id] = null;
      this.utilsSvc.presentToast({
        message: `Ajuste de acopio guardado en Google Sheets: ${isPositive ? '+' : '-'}${amount} unidades.`,
        color: isPositive ? 'success' : 'warning', duration: 2500, position: 'middle'
      });
    } catch (error: any) {
      this.utilsSvc.presentToast({
        message: error?.message || 'No se pudo guardar el ajuste en Google Sheets.',
        color: 'danger', duration: 3500, position: 'middle'
      });
    } finally {
      this.setProductSyncing(product.id, false);
    }
  }

  private mapSheetProduct(item: any, index: number, unitsPerBoxBySap: Map<string, number>): AuditProduct | null {
    const sap = this.normalizeSap(this.readSheetValue(item, ['sap', 'articulo', 'codigoSap', 'codigo_sap']));
    const location = this.normalizeLocation(this.readSheetValue(item, ['location', 'ubicacion', 'rack']));
    if (!sap || !location) return null;

    const sheetUnitsPerBox = this.toPositiveNumber(this.readSheetValue(item, [
      'unitsPerBox', 'units_per_box', 'unidadesPorCaja', 'unidades_por_caja', 'factorCaja'
    ]), 0);
    const unitsPerBox = unitsPerBoxBySap.get(sap) || sheetUnitsPerBox || 1;
    const stock = this.toNumber(this.readSheetValue(item, ['stock', 'existencia', 'cantidad']), 0);
    const name = String(this.readSheetValue(item, [
      'name', 'nombre', 'productName', 'producto', 'descripcion', 'textoBreve'
    ]) || `SAP ${sap}`).trim();

    return {
      id: `sheet:${sap}:${location}:${index}`,
      name,
      sap,
      ean: this.normalizeBarcode(this.readSheetValue(item, ['ean', 'EAN'])),
      dun14: this.normalizeBarcode(this.readSheetValue(item, ['dun14', 'dun_14', 'DUN14'])),
      location,
      stock,
      unitsPerBox,
      category: String(this.readSheetValue(item, ['category', 'categoria']) || '')
    };
  }

  private readSheetValue(item: any, aliases: string[]): any {
    if (typeof item === 'string' || typeof item === 'number') return item;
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

  private normalizeLocation(value: unknown): string {
    return String(value ?? '').trim().toUpperCase().replace(/\s+/g, '');
  }

  private normalizeSap(value: unknown): string {
    const raw = String(value ?? '').trim().toUpperCase();
    return raw.replace(/\.0+$/, '').replace(/^0+(?=\d)/, '');
  }

  private normalizeBarcode(value: unknown): string {
    const raw = String(value ?? '').trim();
    if (!raw) return '-';
    return raw.replace(/\.0+$/, '').replace(/\s+/g, '');
  }

  private toNumber(value: unknown, fallback: number): number {
    const normalized = typeof value === 'string' ? value.replace(',', '.').trim() : value;
    const numericValue = Number(normalized);
    return Number.isFinite(numericValue) ? numericValue : fallback;
  }

  private toPositiveNumber(value: unknown, fallback: number): number {
    const numericValue = this.toNumber(value, fallback);
    return numericValue > 0 ? numericValue : fallback;
  }

  private getUnitsPerBox(product: AuditProduct): number {
    return this.toPositiveNumber(product.unitsPerBox, 1);
  }

  private setProductSyncing(productId: string, syncing: boolean) {
    if (syncing) this.syncingProductIds.add(productId);
    else this.syncingProductIds.delete(productId);
    this.isSyncing = this.syncingProductIds.size > 0;
  }

  private applyLocalStock(productId: string, stock: number) {
    this.allProducts = this.allProducts.map(product =>
      product.id === productId ? { ...product, stock } : product
    );
    this.filterByRack();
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

  private assertSuccessfulResponse(response: any, resourceName: string): void {
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`Google Sheets no pudo entregar ${resourceName} (HTTP ${response.status}).`);
    }
  }

  private resetBottomNav() {
    this.lastScrollTop = 0;
    this.scrollDownStartTop = 0;
    this.navScrollSvc.reset();
  }
}
