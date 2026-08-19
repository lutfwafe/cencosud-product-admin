import { Component, OnDestroy, OnInit } from '@angular/core';
import { AlertController } from '@ionic/angular';
import { addIcons } from 'ionicons';
import {
  storefrontOutline, arrowBackOutline, cubeOutline,
  checkmarkCircleOutline, archiveOutline, addCircleOutline,
  copyOutline, documentTextOutline, barcodeOutline, locationOutline
} from 'ionicons/icons';
import { Utils } from 'src/app/services/utils';
import {
  FirebaseService,
  PickingRollClosure,
  PickingRollCloseItem,
  PickingRollConversionPreview,
  PickingRollMovement,
  PickingRollStatus
} from 'src/app/services/firebase';
import { NavScrollService } from 'src/app/services/nav-scroll.service';
import { PickingRollSheetsSyncService } from 'src/app/services/picking-roll-sheets-sync.service';
import { GoogleSheetsDarkStoreStockService } from 'src/app/services/google-sheets-darkstore-stock.service';
import { GOOGLE_SHEETS_WEB_APP_URL } from 'src/app/services/google-sheets.config';
import { GoogleSheetsInventoryService } from 'src/app/services/google-sheets-inventory.service';

interface PickingDarkStoreStockDetails {
  stockFreeUse: number;
  stockTransfer: number;
  salesUom: string;
  snapshotDate: string;
}

interface PickingInventoryDetails {
  ean: string;
  dun14: string;
  location: string;
  stock: number;
  unitsPerBox: number | null;
  hasAssignedLocation: boolean;
}

interface JumboImageCacheEntry {
  url: string;
  expiresAt: number;
}

@Component({
  selector: 'app-pedidos',
  templateUrl: './pedidos.page.html',
  styleUrls: ['./pedidos.page.scss'],
  standalone: false
})
export class PedidosPage implements OnInit, OnDestroy {
  readonly GOOGLE_URL = GOOGLE_SHEETS_WEB_APP_URL;

  loading: boolean = true;
  isSyncing: boolean = false;
  rawOrders: any[] = [];
  localesGroup: any[] = [];
  selectedLocalGroup: any = null;

  // Control de pestañas en el detalle: 'pendientes' | 'rolls'
  activeTab: string = 'pendientes';
  selectedCategory: string = 'todos';

  // Lista dinámica de Rolls activos para el local seleccionado
  activeRollsList: string[] = [];
  selectedRollToInspect: string = '';
  rollStatuses: { [rollName: string]: PickingRollStatus } = {};
  loadingRollStatuses: boolean = false;
  private rollClosures: { [rollName: string]: PickingRollClosure } = {};
  private rollStatusEpoch = 0;
  private rollClosureUnsubscribe: (() => void) | null = null;
  private watchedRollGroupCode = '';
  private rollStatusRefreshTimer: ReturnType<typeof setTimeout> | null = null;

  // Estados locales para los inputs de cada tarjeta
  pickedAmounts: { [rowIndex: number]: number } = {};
  selectedRolls: { [rowIndex: number]: string } = {};
  editedPickedAmounts: { [rowIndex: number]: number } = {};
  private updatingPickRows = new Set<number>();
  private pendingPickSyncs = 0;
  private lastScrollTop = 0;
  private scrollDownStartTop = 0;
  private imageSearchEpoch = 0;
  private readonly JUMBO_IMAGE_CACHE_KEY = 'product_images_v2';
  private readonly JUMBO_IMAGE_CACHE_TTL = 30 * 24 * 60 * 60 * 1000;
  private readonly JUMBO_IMAGE_MISS_TTL = 24 * 60 * 60 * 1000;
  private loadingOrdersRequest = false;

  // Diccionario dinámico de nombres de locales
  localDictionary: { [code: string]: string } = {};

  constructor(
    private utilsSvc: Utils,
    private firebaseSvc: FirebaseService,
    private pickingRollSheetsSyncSvc: PickingRollSheetsSyncService,
    private inventorySvc: GoogleSheetsInventoryService,
    private darkStoreStockSvc: GoogleSheetsDarkStoreStockService,
    private navScrollSvc: NavScrollService,
    private alertController: AlertController
  ) {
    addIcons({
      storefrontOutline, arrowBackOutline, cubeOutline,
      checkmarkCircleOutline, archiveOutline, addCircleOutline,
      copyOutline, documentTextOutline, barcodeOutline, locationOutline
    });
  }

  ngOnInit() { }

  ionViewWillEnter() {
    this.resetBottomNav();
    this.fetchOrdersAndLocalesFromDrive();
  }

  ionViewWillLeave() {
    this.resetBottomNav();
    this.imageSearchEpoch += 1;
    this.stopWatchingRollClosures();
  }

  ngOnDestroy() {
    this.stopWatchingRollClosures();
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

  private resetBottomNav() {
    this.lastScrollTop = 0;
    this.scrollDownStartTop = 0;
    this.navScrollSvc.reset();
  }

  async fetchOrdersAndLocalesFromDrive() {
    if (this.loadingOrdersRequest) return;
    this.loadingOrdersRequest = true;
    this.loading = this.rawOrders.length === 0;
    try {
      const { CapacitorHttp } = await import('@capacitor/core');
      const cacheBuster = Date.now();

      // Locales, pedidos e inventario se solicitan juntos. Antes los locales se
      // esperaban primero y duplicaban el tiempo de entrada a esta pantalla.
      const categoryBySap = new Map<string, string>();
      const inventoryBySap = new Map<string, PickingInventoryDetails>();
      const darkStoreBySap = new Map<string, PickingDarkStoreStockDetails>();
      const imageBySap = new Map<string, string>();
      const localesRequest = CapacitorHttp.get({
        url: `${this.GOOGLE_URL}?action=getLocales&_=${cacheBuster}`
      }).catch(error => {
        console.warn('Error cargando locales:', error);
        return null;
      });
      const [response, inventoryProducts, localesResponse] = await Promise.all([
        CapacitorHttp.get({ url: `${this.GOOGLE_URL}?action=getOrders&_=${cacheBuster}` }),
        this.inventorySvc.loadInventory(false),
        localesRequest
      ]);

      if (localesResponse) {
        const localesData = typeof localesResponse.data === 'string'
          ? JSON.parse(localesResponse.data)
          : localesResponse.data;
        if (Array.isArray(localesData)) {
          this.localDictionary = {};
          localesData.forEach((item: any) => {
            if (!item.centro || !item.nombre) return;
            this.localDictionary[String(item.centro).trim().toUpperCase()] = String(item.nombre).trim();
          });
        }
      }

      const darkStoreBatch = this.darkStoreStockSvc.getCurrentBatch();

      (darkStoreBatch?.items || []).forEach(item => {
        darkStoreBySap.set(this.normalizeSap(item.sap), {
          stockFreeUse: item.stockFreeUse,
          stockTransfer: item.stockTransfer,
          salesUom: item.salesUom || item.orderUom || '',
          snapshotDate: item.snapshotDate
        });
      });

      const inventoryLookupCompleted = Array.isArray(inventoryProducts);
      inventoryProducts.forEach(inventoryItem => {
        const sap = this.normalizeSap(inventoryItem.sap);
        if (!sap) return;
        const location = String(inventoryItem.location || '').trim();
        const unitsPerBox = Number(inventoryItem.unitsPerBox);
        categoryBySap.set(sap, this.normalizeCategory(inventoryItem.category));
        inventoryBySap.set(sap, {
          ean: this.normalizeBarcode(inventoryItem.ean),
          dun14: this.normalizeBarcode(inventoryItem.dun14),
          location,
          stock: Number.isFinite(Number(inventoryItem.stock)) ? Number(inventoryItem.stock) : 0,
          unitsPerBox: Number.isFinite(unitsPerBox) && unitsPerBox > 0 ? unitsPerBox : null,
          hasAssignedLocation: this.hasAssignedLocation(location)
        });
      });

      const data = typeof response.data === 'string' ? JSON.parse(response.data) : response.data;
      const latestOrderVersions = Array.isArray(data) ? this.getLatestOrderVersions(data) : [];
      this.rawOrders = latestOrderVersions
        .map((item: any) => {
          const normalizedSap = this.normalizeSap(item.articulo);
          const inventory = inventoryBySap.get(normalizedSap) || null;
          const sheetImageUrl = imageBySap.get(normalizedSap) || this.getSheetImageUrl(item);
          return {
            ...item,
            category: categoryBySap.get(normalizedSap) || 'seco',
            inventory,
            darkStoreStock: darkStoreBySap.get(normalizedSap) || null,
            inventoryLookupCompleted,
            productImageUrl: sheetImageUrl,
            productImageLoading: !sheetImageUrl
          };
        });

      // Inicializar valores por defecto para respuesta
      this.rawOrders.forEach(item => {
        const remainingAmount = this.getPendingAmount(item);
        const currentAmount = Number(this.pickedAmounts[item.rowIndex]);
        if (!Number.isFinite(currentAmount) || currentAmount <= 0 || currentAmount > remainingAmount) {
          this.pickedAmounts[item.rowIndex] = remainingAmount || 1;
        }
      });

      this.groupOrdersByLocal();

      // Es informativo y se incorpora cuando llegue, sin retrasar los pedidos.
      void this.darkStoreStockSvc.loadLatest(false)
        .then(batch => this.applyDarkStoreStockToOrders(batch))
        .catch(error => console.warn('No se pudo cargar la referencia de stock DarkStore.', error));
    } catch (error) {
      console.error('Error al sincronizar datos con Drive:', error);
    } finally {
      this.loading = false;
      this.loadingOrdersRequest = false;
    }
  }

  groupOrdersByLocal() {
    const groups: { [key: string]: any } = {};

    this.rawOrders.forEach(order => {
      const provUpper = String(order.proveedor || '').trim().toUpperCase();
      const ceUpper = String(order.ce || '').trim().toUpperCase();

      const groupKey = `${ceUpper}_${provUpper}`;

      const nomProv = this.localDictionary[provUpper] || order.nombreLocal || `Proveedor ${provUpper}`;
      const nomCe = this.localDictionary[ceUpper] || `Centro ${ceUpper}`;

      if (!groups[groupKey]) {
        groups[groupKey] = {
          codigo: groupKey,
          ce: ceUpper,
          proveedor: provUpper,
          nombreProveedor: nomProv,
          nombreCe: nomCe,
          items: []
        };
      }
      groups[groupKey].items.push(order);
    });

    this.localesGroup = Object.keys(groups).map(key => groups[key]);

    // Mantener selección si el usuario está dentro de un local
    if (this.selectedLocalGroup) {
      const activeGroup = this.localesGroup.find(g => g.codigo === this.selectedLocalGroup.codigo);
      if (activeGroup) {
        this.selectedLocalGroup = activeGroup;
        this.updateActiveRollsForSelectedLocal();
      }
    }
  }

  selectLocal(localGroup: any) {
    this.selectedLocalGroup = localGroup;
    this.activeTab = 'pendientes';
    this.selectedCategory = 'todos';
    this.selectedRollToInspect = '';
    this.rollStatuses = {};
    this.rollClosures = {};
    this.updateActiveRollsForSelectedLocal();
    void this.resolveJumboProductImages(localGroup.items || []);
  }

  updateActiveRollsForSelectedLocal() {
    if (!this.selectedLocalGroup) return;

    const usedRolls = new Set<string>();

    this.selectedLocalGroup.items.forEach((item: any) => {
      if (item.roll && item.roll.trim() !== '') {
        usedRolls.add(item.roll.trim());
      }
    });

    if (usedRolls.size === 0) {
      usedRolls.add('Roll 1');
    }

    this.activeRollsList = Array.from(usedRolls).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    this.selectedLocalGroup.items.forEach((item: any) => {
      const assignedRoll = String(item.roll || '').trim();
      if (assignedRoll && this.getPendingAmount(item) > 0) {
        this.selectedRolls[item.rowIndex] = assignedRoll;
      } else if (!this.selectedRolls[item.rowIndex]) {
        this.selectedRolls[item.rowIndex] = this.activeRollsList[0];
      }
    });

    if (!this.selectedRollToInspect && this.activeRollsList.length > 0) {
      this.selectedRollToInspect = this.activeRollsList[0];
    }

    this.watchRollClosuresForSelectedGroup();
    void this.loadRollStatuses();
  }

  private applyDarkStoreStockToOrders(batch: ReturnType<GoogleSheetsDarkStoreStockService['getCurrentBatch']>): void {
    const bySap = new Map<string, PickingDarkStoreStockDetails>();
    (batch?.items || []).forEach(item => {
      bySap.set(this.normalizeSap(item.sap), {
        stockFreeUse: item.stockFreeUse,
        stockTransfer: item.stockTransfer,
        salesUom: item.salesUom || item.orderUom || '',
        snapshotDate: item.snapshotDate
      });
    });
    this.rawOrders.forEach(item => {
      item.darkStoreStock = bySap.get(this.normalizeSap(item.articulo)) || null;
    });
  }

  private watchRollClosuresForSelectedGroup(): void {
    const groupCode = String(this.selectedLocalGroup?.codigo || '').trim().toUpperCase();
    if (!groupCode || (this.rollClosureUnsubscribe && this.watchedRollGroupCode === groupCode)) return;

    this.stopWatchingRollClosures();
    this.watchedRollGroupCode = groupCode;
    this.rollClosureUnsubscribe = this.firebaseSvc.watchPickingRollClosures(groupCode, () => {
      if (groupCode !== String(this.selectedLocalGroup?.codigo || '').trim().toUpperCase()) return;
      if (this.rollStatusRefreshTimer) clearTimeout(this.rollStatusRefreshTimer);
      this.rollStatusRefreshTimer = setTimeout(() => {
        this.rollStatusRefreshTimer = null;
        void this.loadRollStatuses();
      }, 75);
    });
  }

  private stopWatchingRollClosures(): void {
    this.rollClosureUnsubscribe?.();
    this.rollClosureUnsubscribe = null;
    this.watchedRollGroupCode = '';
    if (this.rollStatusRefreshTimer) clearTimeout(this.rollStatusRefreshTimer);
    this.rollStatusRefreshTimer = null;
  }

  onRollSelectChange(rowIndex: number, event: any) {
    const value = event.detail.value;

    if (value === 'NEW_ROLL') {
      const newRollName = this.getNextRollName();

      if (!this.activeRollsList.includes(newRollName)) {
        this.activeRollsList.push(newRollName);
      }

      this.rollStatuses[newRollName] = 'picking';
      this.selectedRolls[rowIndex] = newRollName;
      this.utilsSvc.presentToast({
        message: `Se ha creado el ${newRollName}`,
        color: 'primary', duration: 2000, position: 'top'
      });
    }
  }

  getPendingItems(items: any[]): any[] {
    const pendingItems = (items || []).filter(item => this.getPendingAmount(item) > 0);
    if (this.selectedCategory === 'todos') return pendingItems;
    return pendingItems.filter(item => this.normalizeCategory(item.category) === this.selectedCategory);
  }

  getPendingItemsCount(items: any[]): number {
    return (items || []).filter(item => this.getPendingAmount(item) > 0).length;
  }

  getCategoryCount(items: any[], category: string): number {
    const normalizedCategory = this.normalizeCategory(category);
    return (items || []).filter(item =>
      this.getPendingAmount(item) > 0 &&
      this.normalizeCategory(item.category) === normalizedCategory
    ).length;
  }

  getPendingAmount(item: any): number {
    const requestedAmount = Math.max(0, Number(item?.ctdReparto) || 0);
    const pickedAmount = Math.max(0, Number(item?.ctdEntr) || 0);
    return Math.max(0, requestedAmount - pickedAmount);
  }

  hasPartialPicking(item: any): boolean {
    return Number(item?.ctdEntr || 0) > 0 && this.getPendingAmount(item) > 0;
  }

  getCategoryColor(category: unknown): string {
    const colors: Record<string, string> = {
      congelado: 'danger',
      refrigerado: 'success',
      nonfood: 'tertiary',
      seco: 'medium'
    };
    return colors[this.normalizeCategory(category)] || 'medium';
  }

  getCategoryLabel(category: unknown): string {
    const labels: Record<string, string> = {
      congelado: 'Congelado',
      refrigerado: 'Refrigerado',
      nonfood: 'Non-Food',
      seco: 'Seco'
    };
    return labels[this.normalizeCategory(category)] || 'Seco';
  }

  private normalizeSap(value: unknown): string {
    return String(value ?? '')
      .trim()
      .replace(/\.0+$/, '')
      .replace(/^0+(?=\d)/, '');
  }

  formatDarkStoreDate(value: string | undefined): string {
    const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return match ? `${match[3]}/${match[2]}/${match[1]}` : 'Sin carga';
  }

  private getLatestOrderVersions(orders: any[]): any[] {
    const latestByLine = new Map<string, { item: any; version: number; order: number }>();

    (orders || []).forEach((item, index) => {
      const key = this.getOrderLineKey(item, index);
      const rowIndex = Number(item?.rowIndex);
      const version = Number.isFinite(rowIndex) ? rowIndex : index;
      const current = latestByLine.get(key);

      if (!current || version >= current.version) {
        latestByLine.set(key, {
          item,
          version,
          order: current?.order ?? index
        });
      }
    });

    return Array.from(latestByLine.values())
      .sort((a, b) => a.order - b.order)
      .map(entry => entry.item);
  }

  private getOrderLineKey(item: any, fallbackIndex: number): string {
    const documentNumber = String(item?.docCompra ?? '').trim().toUpperCase();
    const position = String(item?.pos ?? '').trim().toUpperCase();
    const sap = this.normalizeSap(item?.articulo);
    if (!documentNumber || !position || !sap) {
      return `row:${String(item?.rowIndex ?? fallbackIndex)}`;
    }

    return [
      documentNumber,
      position,
      sap,
      String(item?.ce ?? '').trim().toUpperCase(),
      String(item?.proveedor ?? '').trim().toUpperCase()
    ].join('|');
  }

  private normalizeCategory(value: unknown): string {
    const category = String(value ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLowerCase()
      .replace(/[\s_-]+/g, '');

    if (category.includes('congel')) return 'congelado';
    if (category.includes('refrig') || category === 'refri') return 'refrigerado';
    if (category.includes('nonfood') || category.includes('nofood')) return 'nonfood';
    return 'seco';
  }

  private normalizeBarcode(value: unknown): string {
    const barcode = String(value ?? '').trim();
    return ['undefined', 'null', 'n/a', 'na', '-'].includes(barcode.toLowerCase()) ? '' : barcode;
  }

  private hasAssignedLocation(value: unknown): boolean {
    const location = String(value ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLowerCase()
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ');

    if (!location) return false;
    const unassignedValues = [
      'n/a', 'na', 'null', 'undefined', 'pendiente', 'por asignar', 'sin rack', '-'
    ];
    const unassignedPrefixes = [
      'sin asignar', 'sin assignar', 'sin ubicacion', 'no asignado', 'no asignada'
    ];

    return !unassignedValues.includes(location)
      && !unassignedPrefixes.some(prefix => location.startsWith(prefix));
  }

  private getSheetImageUrl(inventoryItem: any): string {
    const value = inventoryItem.imageUrl
      ?? inventoryItem.image
      ?? inventoryItem.imagen
      ?? inventoryItem.urlImagen;
    const url = String(value ?? '').trim();
    return /^https:\/\//i.test(url) ? url : '';
  }

  private async resolveJumboProductImages(orders: any[]): Promise<void> {
    const epoch = ++this.imageSearchEpoch;
    const cache = this.getJumboImageCache();
    const ordersBySap = new Map<string, any[]>();

    orders.forEach(order => {
      if (order.productImageUrl) return;
      const sap = this.normalizeSap(order.articulo);
      if (!sap) {
        order.productImageLoading = false;
        return;
      }

      const cached = cache[sap];
      if (cached && cached.expiresAt > Date.now()) {
        order.productImageUrl = cached.url;
        order.productImageLoading = false;
        return;
      }

      const relatedOrders = ordersBySap.get(sap) || [];
      relatedOrders.push(order);
      ordersBySap.set(sap, relatedOrders);
    });

    const pendingSaps = Array.from(ordersBySap.keys());
    let nextIndex = 0;

    const worker = async () => {
      while (nextIndex < pendingSaps.length && epoch === this.imageSearchEpoch) {
        const sap = pendingSaps[nextIndex++];
        const relatedOrders = ordersBySap.get(sap) || [];
        const ean = relatedOrders.find(order => order.inventory?.ean)?.inventory?.ean
          || this.normalizeBarcode(relatedOrders.find(order => order.ean)?.ean);
        const jumboImageUrl = await this.findJumboImageBySap(sap);
        const openCatalogImageUrl = jumboImageUrl ? '' : await this.findOpenCatalogImageByEan(ean);
        const imageUrl = jumboImageUrl
          || openCatalogImageUrl
          || await this.findTrustedRetailerImageByEan(ean);
        if (epoch !== this.imageSearchEpoch) return;

        relatedOrders.forEach(order => {
          order.productImageUrl = imageUrl;
          order.productImageLoading = false;
        });

        cache[sap] = {
          url: imageUrl,
          expiresAt: Date.now() + (imageUrl ? this.JUMBO_IMAGE_CACHE_TTL : this.JUMBO_IMAGE_MISS_TTL)
        };
      }
    };

    const concurrency = Math.min(3, pendingSaps.length);
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    if (epoch === this.imageSearchEpoch) this.saveJumboImageCache(cache);
  }

  private async findJumboImageBySap(sap: string): Promise<string> {
    try {
      const { CapacitorHttp } = await import('@capacitor/core');
      const response = await CapacitorHttp.get({
        url: `https://www.jumbo.cl/busqueda?ft=${encodeURIComponent(sap)}`,
        headers: { Accept: 'text/html' }
      });

      if (response.status < 200 || response.status >= 300) return '';
      const html = typeof response.data === 'string' ? response.data : JSON.stringify(response.data);
      const matches = html.match(/https:\/\/jumbocl\.vtex(?:img\.com\.br|assets\.com)\/arquivos\/ids\/[^"'<>\\\s]+/gi) || [];
      const imageUrl = matches.find(url => /\.(?:jpe?g|png|webp)(?:\?|$)/i.test(url));
      return imageUrl ? this.decodeImageUrl(imageUrl) : '';
    } catch (error) {
      console.warn(`No se pudo obtener la imagen Jumbo del SAP ${sap}.`, error);
      return '';
    }
  }

  private async findOpenCatalogImageByEan(ean: string): Promise<string> {
    const requestedCode = this.normalizeGtin(ean);
    if (!requestedCode) return '';

    try {
      const { CapacitorHttp } = await import('@capacitor/core');
      const response = await CapacitorHttp.get({
        url: `https://world.openfoodfacts.org/api/v3/product/${encodeURIComponent(ean)}`,
        params: {
          fields: 'code,product_name,image_front_url,image_url',
          product_type: 'all'
        },
        headers: {
          Accept: 'application/json',
          'User-Agent': 'DarkStoreInventory/1.0'
        }
      });

      if (response.status < 200 || response.status >= 300) return '';
      const data = typeof response.data === 'string' ? JSON.parse(response.data) : response.data;
      const returnedCode = this.normalizeGtin(data?.product?.code);
      if (data?.status !== 'success' || returnedCode !== requestedCode) return '';

      const imageUrl = String(data.product.image_front_url || data.product.image_url || '').trim();
      return this.isAllowedOpenCatalogImage(imageUrl) ? imageUrl : '';
    } catch (error) {
      console.warn(`No se encontró una imagen alternativa para el EAN ${ean}.`, error);
      return '';
    }
  }

  private async findTrustedRetailerImageByEan(ean: string): Promise<string> {
    const requestedCode = this.normalizeGtin(ean);
    if (!requestedCode) return '';

    const catalogs = [
      {
        endpoint: 'https://cugat.cl/wp-json/wc/store/v1/products',
        allowedHost: 'cugat.cl'
      },
      {
        endpoint: 'https://papudo.ayfmarket.cl/wp-json/wc/store/v1/products',
        allowedHost: 'papudo.ayfmarket.cl'
      }
    ];

    const { CapacitorHttp } = await import('@capacitor/core');
    for (const catalog of catalogs) {
      try {
        const response = await CapacitorHttp.get({
          url: catalog.endpoint,
          params: { search: ean, per_page: '3' },
          headers: { Accept: 'application/json' }
        });
        if (response.status < 200 || response.status >= 300) continue;

        const products = typeof response.data === 'string' ? JSON.parse(response.data) : response.data;
        if (!Array.isArray(products)) continue;

        const exactProduct = products.find(product => this.normalizeGtin(product?.sku) === requestedCode);
        const imageUrl = String(exactProduct?.images?.[0]?.src || '').trim();
        if (this.isAllowedRetailerImage(imageUrl, catalog.allowedHost)) return imageUrl;
      } catch (error) {
        console.warn(`No se pudo consultar el catálogo ${catalog.allowedHost}.`, error);
      }
    }

    return '';
  }

  private normalizeGtin(value: unknown): string {
    return String(value ?? '').replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  }

  private isAllowedOpenCatalogImage(value: string): boolean {
    try {
      const url = new URL(value);
      const allowedHosts = [
        'images.openfoodfacts.org',
        'images.openproductsfacts.org',
        'images.openbeautyfacts.org',
        'images.openpetfoodfacts.org'
      ];
      return url.protocol === 'https:' && allowedHosts.includes(url.hostname.toLowerCase());
    } catch {
      return false;
    }
  }

  private isAllowedRetailerImage(value: string, allowedHost: string): boolean {
    try {
      const url = new URL(value);
      const hostname = url.hostname.toLowerCase();
      return url.protocol === 'https:'
        && (hostname === allowedHost || hostname.endsWith(`.${allowedHost}`));
    } catch {
      return false;
    }
  }

  private decodeImageUrl(url: string): string {
    return url
      .replace(/\\u0026/gi, '&')
      .replace(/&amp;/gi, '&')
      .replace(/\\\//g, '/');
  }

  private getJumboImageCache(): Record<string, JumboImageCacheEntry> {
    try {
      const parsed = JSON.parse(localStorage.getItem(this.JUMBO_IMAGE_CACHE_KEY) || '{}');
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  private saveJumboImageCache(cache: Record<string, JumboImageCacheEntry>): void {
    const activeCache = Object.keys(cache).reduce((result, sap) => {
      if (cache[sap]?.expiresAt > Date.now()) result[sap] = cache[sap];
      return result;
    }, {} as Record<string, JumboImageCacheEntry>);
    localStorage.setItem(this.JUMBO_IMAGE_CACHE_KEY, JSON.stringify(activeCache));
  }

  onProductImageError(item: any): void {
    if (!item) return;
    const sap = this.normalizeSap(item.articulo);
    const cache = this.getJumboImageCache();
    if (sap && cache[sap]) {
      delete cache[sap];
      }
    item.productImageUrl = '';
    item.productImageLoading = false;
  }

  getItemsInRoll(rollName: string): any[] {
    if (!this.selectedLocalGroup) return [];
    return this.selectedLocalGroup.items.filter((i: any) => i.roll === rollName);
  }

  getRollItemsCount(rollName: string): number {
    return this.getItemsInRoll(rollName).length;
  }

  getRollTotalUnits(rollName: string): number {
    return this.getItemsInRoll(rollName).reduce((sum, item) => sum + Number(item.ctdEntr || 0), 0);
  }

  trackByLocal(_index: number, local: any): string {
    return String(local?.codigo || `${local?.ce || ''}_${local?.proveedor || ''}`);
  }

  trackByOrder(index: number, item: any): string {
    return String(item?.rowIndex || `${item?.docCompra || ''}_${item?.pos || ''}_${index}`);
  }

  trackByRoll(_index: number, rollName: string): string {
    return rollName;
  }

  getRollPickedSummary(rollName: string): string {
    const totals = new Map<string, number>();
    this.getItemsInRoll(rollName).forEach(item => {
      const unit = String(item.ump || 'UN').trim().toUpperCase();
      totals.set(unit, (totals.get(unit) || 0) + Number(item.ctdEntr || 0));
    });
    return Array.from(totals.entries()).map(([unit, amount]) => `${amount} ${unit}`).join(' · ');
  }

  getEditedPickedAmount(item: any): number {
    const rowIndex = Number(item.rowIndex);
    const editedAmount = this.editedPickedAmounts[rowIndex];
    return Number.isFinite(editedAmount) ? editedAmount : Number(item.ctdEntr || 0);
  }

  setEditedPickedAmount(item: any, value: unknown): void {
    const parsedValue = Number(value);
    if (!Number.isFinite(parsedValue)) return;
    this.editedPickedAmounts[Number(item.rowIndex)] = Math.trunc(parsedValue);
  }

  adjustEditedPickedAmount(item: any, delta: number): void {
    const requestedAmount = Math.max(1, Number(item.ctdReparto || 1));
    const nextAmount = Math.min(requestedAmount, Math.max(1, this.getEditedPickedAmount(item) + delta));
    this.editedPickedAmounts[Number(item.rowIndex)] = nextAmount;
  }

  hasEditedPickedAmount(item: any): boolean {
    return this.getEditedPickedAmount(item) !== Number(item.ctdEntr || 0);
  }

  isPickItemUpdating(item: any): boolean {
    return this.updatingPickRows.has(Number(item.rowIndex));
  }

  isRollClosed(rollName: string): boolean {
    return this.rollStatuses[rollName] === 'closed';
  }

  isRollClosing(rollName: string): boolean {
    return this.rollStatuses[rollName] === 'closing';
  }

  getRollStatusLabel(rollName: string): string {
    if (this.requiresRollUnitCorrection(rollName)) return 'Requiere ajuste U/M';
    if (this.isRollClosed(rollName)) return 'Cerrado';
    if (this.isRollClosing(rollName)) return 'Cerrando…';
    return 'En picking';
  }

  requiresRollUnitCorrection(rollName: string): boolean {
    return this.rollClosures[rollName]?.requiresUnitConversion === true;
  }

  private async loadRollStatuses(): Promise<void> {
    if (!this.selectedLocalGroup) return;

    const epoch = ++this.rollStatusEpoch;
    const groupCode = String(this.selectedLocalGroup.codigo || '');
    const rolls = [...this.activeRollsList];
    this.loadingRollStatuses = true;
    rolls.forEach(rollName => {
      if (!this.rollStatuses[rollName]) this.rollStatuses[rollName] = 'picking';
    });

    const closures = await Promise.all(rolls.map(async rollName => {
      const items = this.getRollCloseItems(rollName);
      if (items.length === 0) {
        return { rollName, closure: null as PickingRollClosure | null };
      }
      try {
        const closure = await this.firebaseSvc.getPickingRollClosure(groupCode, rollName, items);
        return { rollName, closure };
      } catch (error) {
        console.warn(`No se pudo consultar el estado de ${rollName}`, error);
        return { rollName, closure: null as PickingRollClosure | null };
      }
    }));

    if (epoch !== this.rollStatusEpoch || groupCode !== String(this.selectedLocalGroup?.codigo || '')) return;

    let detectedRemoteClosure = false;
    closures.forEach(({ rollName, closure }) => {
      if (!closure) return;
      const wasClosed = this.rollStatuses[rollName] === 'closed';
      this.rollClosures[rollName] = closure;
      this.rollStatuses[rollName] = closure.status;
      if (!wasClosed && closure.status === 'closed') detectedRemoteClosure = true;
      if (closure.status === 'closed' && (!closure.sheetsSynced || closure.sheetsSyncVersion < 2) && closure.movements.length > 0) {
        void this.syncClosedRollWithSheets(closure, false).catch(error => {
          console.warn(`La sincronización pendiente de ${rollName} todavía no pudo completarse.`, error);
        });
      }
    });
    this.loadingRollStatuses = false;
    this.ensurePendingItemsUseOpenRoll();
    if (detectedRemoteClosure && !this.loading) void this.fetchOrdersAndLocalesFromDrive();
  }

  private ensurePendingItemsUseOpenRoll(): void {
    if (!this.selectedLocalGroup) return;
    const pendingItems = this.getPendingItems(this.selectedLocalGroup.items);
    if (pendingItems.length === 0) return;

    let openRoll = this.activeRollsList.find(rollName => !this.isRollClosed(rollName));
    if (!openRoll) {
      openRoll = this.getNextRollName();
      this.activeRollsList.push(openRoll);
      this.rollStatuses[openRoll] = 'picking';
    }

    pendingItems.forEach(item => {
      const assignedRoll = String(item.roll || '').trim();
      if (assignedRoll && Number(item.ctdEntr || 0) > 0) {
        this.selectedRolls[item.rowIndex] = assignedRoll;
        return;
      }
      const selected = this.selectedRolls[item.rowIndex];
      if (!selected || this.isRollClosed(selected)) this.selectedRolls[item.rowIndex] = openRoll!;
    });
  }

  private getNextRollName(): string {
    let number = 1;
    while (this.activeRollsList.includes(`Roll ${number}`)) number += 1;
    return `Roll ${number}`;
  }

  private getRollCloseItems(rollName: string): PickingRollCloseItem[] {
    return this.getItemsInRoll(rollName).map(item => ({
      rowIndex: item.rowIndex,
      sap: item.articulo,
      amount: Number(item.ctdEntr || 0),
      productName: item.textoBreve,
      ean: item.inventory?.ean,
      dun14: item.inventory?.dun14,
      location: item.inventory?.location,
      documentNumber: item.docCompra,
      unitOfMeasure: item.ump,
      unitsPerBox: item.inventory?.unitsPerBox || undefined,
      stock: item.inventory?.stock,
      inventoryRegistered: item.inventory ? true : (item.inventoryLookupCompleted ? false : undefined),
      hasAssignedLocation: item.inventory?.hasAssignedLocation === true
    }));
  }

  async confirmCloseRoll(rollName: string): Promise<void> {
    if (!rollName || (this.isRollClosed(rollName) && !this.requiresRollUnitCorrection(rollName)) || this.isRollClosing(rollName)) return;
    if (this.loadingRollStatuses || this.pendingPickSyncs > 0) {
      this.utilsSvc.presentToast({ message: 'Espera a que terminen los pickeos pendientes antes de cerrar el roll.', color: 'warning', duration: 2800, position: 'middle' });
      return;
    }
    const items = this.getRollCloseItems(rollName);
    if (items.length === 0) {
      this.utilsSvc.presentToast({ message: 'El roll todavía no contiene productos.', color: 'warning', duration: 2500, position: 'middle' });
      return;
    }

    if (!this.requiresRollUnitCorrection(rollName)) {
      const partialItems = this.getItemsInRoll(rollName).filter(item => this.getPendingAmount(item) > 0);
      if (partialItems.length > 0) {
        const firstItem = partialItems[0];
        this.utilsSvc.presentToast({
          message: `No se puede cerrar ${rollName}: faltan ${this.getPendingAmount(firstItem)} ${firstItem.ump || 'UN'} de ${firstItem.textoBreve}${partialItems.length > 1 ? ` y hay ${partialItems.length - 1} SKU incompletos más` : ''}.`,
          color: 'warning', duration: 5000, position: 'middle'
        });
        return;
      }
    }

    let preview: PickingRollConversionPreview;
    try {
      preview = await this.firebaseSvc.getPickingRollConversionPreview(items);
    } catch (error: any) {
      this.utilsSvc.presentToast({
        message: error?.message || 'No se pudo calcular la equivalencia de unidades.',
        color: 'danger', duration: 4500, position: 'middle'
      });
      return;
    }

    const isCorrection = this.requiresRollUnitCorrection(rollName);
    const uncontrolledMessage = preview.uncontrolledItems.length > 0
      ? ` ${preview.uncontrolledItems.length} SKU sin registro ni ubicación quedarán en el roll, sin restricción ni descuento de stock.`
      : '';
    const alert = await this.alertController.create({
      header: isCorrection ? 'Corregir unidades del picking' : 'Cerrar picking',
      message: `${this.getRollPickedSummary(rollName)} equivalen a ${preview.totalInventoryUnits} unidades controladas de inventario.${uncontrolledMessage} ${isCorrection ? 'Se descontará solamente la diferencia que quedó pendiente.' : `Después del cierre no se podrán agregar más productos a ${rollName}.`}`,
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        { text: isCorrection ? 'Corregir inventario' : 'Cerrar y ajustar', role: 'confirm' }
      ]
    });
    await alert.present();
    const result = await alert.onDidDismiss();
    if (result.role === 'confirm') await this.closeRoll(rollName, items);
  }

  private async closeRoll(rollName: string, items: PickingRollCloseItem[]): Promise<void> {
    this.rollStatuses[rollName] = 'closing';
    this.beginPickSync();

    let closure: PickingRollClosure;
    let wasAlreadyClosed = false;
    let wasCorrected = false;
    try {
      const user = this.utilsSvc.getFromLocalStorage('user');
      const result = await this.firebaseSvc.closePickingRoll({
        groupCode: String(this.selectedLocalGroup.codigo || ''),
        groupName: `${this.selectedLocalGroup.nombreCe || ''} - ${this.selectedLocalGroup.nombreProveedor || ''}`,
        rollName,
        items,
        user
      });
      closure = result;
      wasAlreadyClosed = result.result === 'already-closed';
      wasCorrected = result.result === 'corrected';
      this.rollClosures[rollName] = result;
      this.rollStatuses[rollName] = 'closed';
      this.updateDisplayedInventory(result.movements);
    } catch (error: any) {
      console.error('No se pudo cerrar el roll', error);
      this.rollStatuses[rollName] = 'picking';
      this.utilsSvc.presentToast({
        message: error?.message || 'No se pudo cerrar el picking.',
        color: 'danger', duration: 4500, position: 'middle'
      });
      this.endPickSync();
      return;
    }

    try {
      if (!closure.sheetsSynced || closure.sheetsSyncVersion < 2) {
        await this.syncClosedRollWithSheets(closure, true);
      }
      this.utilsSvc.presentToast({
        message: wasAlreadyClosed
          ? `${rollName} ya estaba cerrado; no se descontó inventario nuevamente.`
          : (wasCorrected
            ? `${rollName} corregido. Se descontó la diferencia según sus unidades por caja.`
            : `${rollName} cerrado. Inventario ajustado correctamente.${closure.uncontrolledItems.length > 0 ? ` ${closure.uncontrolledItems.length} SKU sin control de stock no fueron descontados.` : ''}`),
        color: 'success', duration: 3500, position: 'middle'
      });
    } catch (error: any) {
      console.error('El inventario se ajustó, pero Sheets quedó pendiente', error);
      this.utilsSvc.presentToast({
        message: `${rollName} quedó cerrado y el stock fue descontado. ${error?.message || 'Google Sheets quedó incompleto.'} Se reintentará al volver a abrir el pedido.`,
        color: 'warning', duration: 6500, position: 'middle'
      });
    } finally {
      this.endPickSync();
      this.ensurePendingItemsUseOpenRoll();
    }
  }

  private async syncClosedRollWithSheets(closure: PickingRollClosure, showProgress: boolean): Promise<void> {
    if (closure.movements.length === 0 || (closure.sheetsSynced && closure.sheetsSyncVersion >= 2)) return;
    if (showProgress) this.isSyncing = true;
    await this.pickingRollSheetsSyncSvc.syncClosure(closure, this.GOOGLE_URL);

    closure.sheetsSynced = true;
    closure.sheetsSyncVersion = 2;
    try {
      await this.firebaseSvc.markPickingRollSheetsSynced(closure.closureId);
    } catch (error) {
      console.warn('El cierre llegó a Sheets, pero no se pudo guardar la marca de sincronización.', error);
    }
  }

  private updateDisplayedInventory(movements: PickingRollMovement[]): void {
    const stockBySap = new Map<string, number>();
    movements.forEach(movement => stockBySap.set(this.normalizeSap(movement.sap), movement.newStock));
    this.rawOrders.forEach(item => {
      const stock = stockBySap.get(this.normalizeSap(item.articulo));
      if (stock !== undefined && item.inventory) item.inventory.stock = stock;
    });
  }

  // =========================================================================
  // EXTRACCIÓN A PORTAPAPELES PARA SAP
  // =========================================================================

  // Copia la lista de códigos SAP únicos del Roll en líneas independientes
  copyRollSaps() {
    if (!this.selectedRollToInspect) return;

    const items = this.getItemsInRoll(this.selectedRollToInspect);
    const saps = Array.from(new Set(items.map((i: any) => String(i.articulo).trim()))).filter(Boolean);

    if (saps.length === 0) {
      this.utilsSvc.presentToast({ message: 'No hay artículos SAP en este Roll', color: 'warning', duration: 2000, position: 'middle' });
      return;
    }

    const textToCopy = saps.join('\n');
    this.executeCopyToClipboard(textToCopy, `¡Copiados ${saps.length} códigos SAP al portapapeles!`);
  }

  // Copia la lista de Órdenes de Compra / Docs únicos del Roll en líneas independientes
  copyRollDocs() {
    if (!this.selectedRollToInspect) return;

    const items = this.getItemsInRoll(this.selectedRollToInspect);
    const docs = Array.from(new Set(items.map((i: any) => String(i.docCompra).trim()))).filter(Boolean);

    if (docs.length === 0) {
      this.utilsSvc.presentToast({ message: 'No hay Documentos de Compra en este Roll', color: 'warning', duration: 2000, position: 'middle' });
      return;
    }

    const textToCopy = docs.join('\n');
    this.executeCopyToClipboard(textToCopy, `¡Copiados ${docs.length} Documentos de Compra al portapapeles!`);
  }

  private executeCopyToClipboard(text: string, successMessage: string) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => {
        this.utilsSvc.presentToast({ message: successMessage, color: 'success', duration: 2500, position: 'top' });
      }).catch(() => this.fallbackCopy(text, successMessage));
    } else {
      this.fallbackCopy(text, successMessage);
    }
  }

  private fallbackCopy(text: string, successMessage: string) {
    const textArea = document.createElement('textarea');
    textArea.value = text;
    document.body.appendChild(textArea);
    textArea.select();
    try {
      document.execCommand('copy');
      this.utilsSvc.presentToast({ message: successMessage, color: 'success', duration: 2500, position: 'top' });
    } catch (e) {
      this.utilsSvc.presentToast({ message: 'No se pudo acceder al portapapeles', color: 'danger', duration: 2500, position: 'middle' });
    } finally {
      document.body.removeChild(textArea);
    }
  }

  // CONFIRMAR PICKING DE UN ITEM
  confirmPickItem(item: any): void {
    const rowIndex = Number(item.rowIndex);
    const amountToAdd = Number(this.pickedAmounts[item.rowIndex]);
    const previousPickedAmount = Math.max(0, Number(item.ctdEntr) || 0);
    const previousRoll = String(item.roll || '').trim();
    const rollSelected = this.selectedRolls[item.rowIndex] || previousRoll || 'Roll 1';
    const remainingAmount = this.getPendingAmount(item);

    if (this.isPickItemUpdating(item)) return;

    if (this.loadingRollStatuses) {
      this.utilsSvc.presentToast({ message: 'Estamos verificando el estado de los rolls.', color: 'medium', duration: 1800, position: 'middle' });
      return;
    }

    if (this.isRollClosed(rollSelected) || this.isRollClosing(rollSelected)) {
      this.utilsSvc.presentToast({ message: `${rollSelected} ya está cerrado. Selecciona un roll en picking.`, color: 'warning', duration: 3000, position: 'middle' });
      return;
    }

    if (!Number.isInteger(amountToAdd) || amountToAdd <= 0) {
      this.utilsSvc.presentToast({ message: 'Ingresa una cantidad entera mayor a 0', color: 'warning', duration: 2500, position: 'middle' });
      return;
    }

    if (amountToAdd > remainingAmount) {
      this.utilsSvc.presentToast({ message: `Solo quedan ${remainingAmount} ${item.ump || 'UN'} pendientes`, color: 'danger', duration: 3000, position: 'middle' });
      return;
    }

    if (previousPickedAmount > 0 && previousRoll && rollSelected !== previousRoll) {
      this.selectedRolls[item.rowIndex] = previousRoll;
      this.utilsSvc.presentToast({
        message: `Este producto ya tiene ${previousPickedAmount} ${item.ump || 'UN'} en ${previousRoll}. Debes completar el remanente en el mismo roll.`,
        color: 'warning', duration: 4000, position: 'middle'
      });
      return;
    }

    const cumulativePickedAmount = previousPickedAmount + amountToAdd;

    // Actualiza la vista en el mismo ciclo del clic; la red queda en segundo plano.
    item.roll = rollSelected;
    item.ctdEntr = cumulativePickedAmount;
    this.pickedAmounts[rowIndex] = this.getPendingAmount(item) || 1;
    this.ensureRollIsVisible(rollSelected);
    this.updatingPickRows.add(rowIndex);
    this.beginPickSync();

    void this.syncPickItem(item, cumulativePickedAmount, rollSelected, previousRoll, previousPickedAmount, 'pick');
  }

  updatePickedItem(item: any): void {
    const rollName = String(item.roll || '').trim();
    const amountToPick = this.getEditedPickedAmount(item);

    if (!this.canEditPickedItem(item, rollName)) return;

    if (!Number.isInteger(amountToPick) || amountToPick <= 0) {
      this.utilsSvc.presentToast({ message: 'La cantidad debe ser un número entero mayor a 0. Para quitar todo, usa Despickear.', color: 'warning', duration: 3000, position: 'middle' });
      return;
    }

    if (amountToPick > Number(item.ctdReparto || 0)) {
      this.utilsSvc.presentToast({ message: `No puedes superar las ${item.ctdReparto} ${item.ump || 'UN'} solicitadas.`, color: 'danger', duration: 3000, position: 'middle' });
      return;
    }

    if (amountToPick === Number(item.ctdEntr || 0)) return;
    this.applyPickedItemChange(item, amountToPick, rollName, 'edit');
  }

  async confirmUnpickItem(item: any): Promise<void> {
    const rollName = String(item.roll || '').trim();
    if (!this.canEditPickedItem(item, rollName)) return;

    const alert = await this.alertController.create({
      header: 'Despickear producto',
      message: `¿Quieres quitar ${item.textoBreve} de ${rollName} y devolverlo a Pendientes?`,
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        {
          text: 'Sí, despickear',
          role: 'destructive',
          handler: () => this.applyPickedItemChange(item, 0, '', 'unpick')
        }
      ]
    });

    await alert.present();
  }

  private canEditPickedItem(item: any, rollName: string): boolean {
    if (!rollName || this.loadingRollStatuses) {
      this.utilsSvc.presentToast({ message: 'Estamos verificando el estado del roll.', color: 'medium', duration: 1800, position: 'middle' });
      return false;
    }

    if (this.isRollClosed(rollName) || this.isRollClosing(rollName)) {
      this.utilsSvc.presentToast({ message: `${rollName} está cerrado y ya no admite cambios.`, color: 'warning', duration: 2800, position: 'middle' });
      return false;
    }

    if (this.isPickItemUpdating(item)) return false;
    return true;
  }

  private applyPickedItemChange(
    item: any,
    amountToPick: number,
    rollName: string,
    operation: 'edit' | 'unpick'
  ): void {
    const rowIndex = Number(item.rowIndex);
    const previousRoll = item.roll;
    const previousPickedAmount = item.ctdEntr;

    item.roll = rollName;
    item.ctdEntr = amountToPick;
    this.pickedAmounts[rowIndex] = this.getPendingAmount(item) || 1;
    delete this.editedPickedAmounts[rowIndex];

    if (operation === 'unpick') {
      this.pickedAmounts[rowIndex] = this.getPendingAmount(item) || 1;
      this.selectedRolls[rowIndex] = previousRoll;
    }

    this.updatingPickRows.add(rowIndex);
    this.beginPickSync();
    void this.syncPickItem(item, amountToPick, rollName, previousRoll, previousPickedAmount, operation);
  }

  private async syncPickItem(
    item: any,
    amountToPick: number,
    rollSelected: string,
    previousRoll: any,
    previousPickedAmount: any,
    operation: 'pick' | 'edit' | 'unpick'
  ): Promise<void> {
    let driveConfirmed = false;
    try {
      const { CapacitorHttp } = await import('@capacitor/core');

      const sheetResponse = await CapacitorHttp.post({
        url: this.GOOGLE_URL,
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        data: {
          action: 'pick_order_item',
          rowIndex: item.rowIndex,
          pickedAmount: amountToPick,
          rollName: rollSelected
        }
      });

      if (sheetResponse.status < 200 || sheetResponse.status >= 300) {
        throw new Error(`Google Sheets respondió HTTP ${sheetResponse.status}`);
      }

      const rawSheetData = typeof sheetResponse.data === 'string' ? sheetResponse.data.trim() : '';
      const sheetData = rawSheetData.startsWith('{')
        ? JSON.parse(rawSheetData)
        : sheetResponse.data;
      if (sheetData?.success === false) {
        throw new Error(sheetData.message || 'Google Sheets rechazó el picking');
      }
      driveConfirmed = true;

      const addedAmount = Math.max(0, amountToPick - Number(previousPickedAmount || 0));
      const pendingAmount = this.getPendingAmount(item);
      const successMessage = operation === 'unpick'
        ? 'Producto devuelto a Pendientes. No se realizó ningún ajuste de inventario.'
        : operation === 'edit'
          ? `Cantidad actualizada a ${amountToPick} ${item.ump || 'UN'} en ${rollSelected}.`
          : `¡Guardado! Se agregaron ${addedAmount} ${item.ump || 'UN'} a ${rollSelected}. Total pickeado: ${amountToPick}.${pendingAmount > 0 ? ` Quedan ${pendingAmount} pendientes.` : ' Línea completada.'}`;

      this.utilsSvc.presentToast({
        message: successMessage,
        color: 'success', duration: 2500, position: 'middle'
      });

    } catch (error: any) {
      console.error(error);
      if (!driveConfirmed) {
        item.roll = previousRoll;
        item.ctdEntr = previousPickedAmount;
        this.pickedAmounts[Number(item.rowIndex)] = this.getPendingAmount(item) || 1;
        this.utilsSvc.presentToast({
          message: operation === 'unpick'
            ? 'No se pudo despickear en Google Sheets. El producto permanece en el roll.'
            : operation === 'edit'
              ? 'No se pudo guardar el ajuste en Google Sheets. Se restauró la cantidad anterior.'
              : 'No se pudo sincronizar con Drive. El producto volvió a pendientes.',
          color: 'danger', duration: 3500, position: 'middle'
        });
      } else {
        this.utilsSvc.presentToast({
          message: 'El pickeo quedó guardado en Drive.',
          color: 'warning', duration: 3500, position: 'middle'
        });
      }
    } finally {
      this.updatingPickRows.delete(Number(item.rowIndex));
      this.endPickSync();
    }
  }

  private ensureRollIsVisible(rollName: string): void {
    if (!this.activeRollsList.includes(rollName)) {
      this.activeRollsList = [...this.activeRollsList, rollName]
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    }
    if (!this.rollStatuses[rollName]) this.rollStatuses[rollName] = 'picking';
    if (!this.selectedRollToInspect) this.selectedRollToInspect = rollName;
  }

  private beginPickSync(): void {
    this.pendingPickSyncs += 1;
    this.isSyncing = true;
  }

  private endPickSync(): void {
    this.pendingPickSyncs = Math.max(0, this.pendingPickSyncs - 1);
    this.isSyncing = this.pendingPickSyncs > 0;
  }
}
