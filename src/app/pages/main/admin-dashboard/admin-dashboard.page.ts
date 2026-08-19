import { Component, OnDestroy, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AlertController, IonicModule } from '@ionic/angular';
import {
  FirebaseService,
  PickingRollClosure,
  PickingRollCloseItem,
  PickingRollConversionPreview,
  PickingRollMovement,
  PickingRollStatus
} from 'src/app/services/firebase';
import { Subscription } from 'rxjs';
import Chart from 'chart.js/auto';
import { addIcons } from 'ionicons';
import {
  searchOutline, cube, warning, person,
  trendingUp, arrowUp, arrowDown, downloadOutline, cloudUploadOutline,
  storefrontOutline, arrowBackOutline, checkmarkCircleOutline,
  copyOutline, documentTextOutline, syncOutline, gridOutline,
  fileTrayFullOutline, layersOutline, arrowForwardOutline,
  chevronUpOutline, chevronDownOutline, peopleOutline,
  personAddOutline, shieldCheckmarkOutline
} from 'ionicons/icons';
import { Product } from 'src/app/models/product.model';
import { User, UserRole } from 'src/app/models/user.model';
import { PickingRollSheetsSyncService } from 'src/app/services/picking-roll-sheets-sync.service';
import { GoogleSheetsInventoryService } from 'src/app/services/google-sheets-inventory.service';
import { GoogleSheetsDarkStoreStockService } from 'src/app/services/google-sheets-darkstore-stock.service';
import {
  DarkStoreStockBatch,
  DarkStoreStockImportSummary,
  DarkStoreStockItem,
  DarkStoreStockParseResult
} from 'src/app/models/darkstore-stock.model';
import { GOOGLE_SHEETS_WEB_APP_URL } from 'src/app/services/google-sheets.config';
import { ReplenishmentAlertService } from 'src/app/services/replenishment-alert.service';
import {
  ReplenishmentAlert,
  ReplenishmentLocationSummary,
  ReplenishmentSourceStatus
} from 'src/app/models/replenishment-alert.model';

type AdminSection = 'overview' | 'orders' | 'inventory' | 'replenishment' | 'darkstoreStock' | 'users';
type ReplenishmentFilter = 'all' | 'critical' | 'replenishment' | 'darkstore-break';
type ReplenishmentSourceFilter = 'all' | ReplenishmentSourceStatus;

type ManagedUser = Omit<User, 'role'> & {
  documentId: string;
  role?: UserRole | 'operator';
};

interface AdminPickingInventoryDetails {
  location: string;
  stock: number;
  unitsPerBox: number | null;
  hasAssignedLocation: boolean;
}

@Component({
  selector: 'app-admin-dashboard',
  templateUrl: './admin-dashboard.page.html',
  styleUrls: ['./admin-dashboard.page.scss'],
  standalone: true,
  imports: [IonicModule, CommonModule, FormsModule]
})
export class AdminDashboardPage implements OnDestroy {

  firebaseSvc = inject(FirebaseService);
  alertController = inject(AlertController);
  pickingRollSheetsSyncSvc = inject(PickingRollSheetsSyncService);
  private inventorySvc = inject(GoogleSheetsInventoryService);
  private darkStoreStockSvc = inject(GoogleSheetsDarkStoreStockService);
  private replenishmentAlertSvc = inject(ReplenishmentAlertService);

  // Variables dinámicas del Dashboard
  totalStock: number = 0;
  lowStockItems: number = 0;
  recentMovements: any[] = [];
  topOperator: string = 'Calculando...';
  topProduct: string = 'Calculando...';
  activeSection: AdminSection = 'overview';
  showUploadPanel: boolean = false;
  inventorySearch: string = '';
  dashboardMovements: any[] = [];

  // Stock general DarkStore (solo Google Sheets)
  darkStoreBatch: DarkStoreStockBatch | null = null;
  darkStoreImports: DarkStoreStockImportSummary[] = [];
  darkStorePreview: DarkStoreStockParseResult | null = null;
  rawDarkStoreText: string = '';
  darkStoreFileName: string = '';
  darkStoreSearch: string = '';
  loadingDarkStoreStock: boolean = false;
  uploadingDarkStoreStock: boolean = false;
  darkStoreLoadError: string = '';
  darkStoreHistoryError: string = '';
  private darkStoreBySap = new Map<string, DarkStoreStockItem>();
  private acopioBySap = new Map<string, Product>();

  // Alertas de quiebre: el umbral se evalúa en cajas equivalentes.
  stockAlerts: ReplenishmentAlert[] = [];
  replenishmentSearch: string = '';
  replenishmentFilter: ReplenishmentFilter = 'all';
  replenishmentSourceFilter: ReplenishmentSourceFilter = 'all';
  loadingReplenishment: boolean = false;
  replenishmentLoadError: string = '';

  // Gestión de usuarios (solo administradores)
  users: ManagedUser[] = [];
  loadingUsers: boolean = false;
  creatingUser: boolean = false;
  updatingUserId: string = '';
  newUser: { name: string; email: string; password: string; role: UserRole } = {
    name: '',
    email: '',
    password: '',
    role: 'movilizador'
  };

  // 1. Carga masiva de Pedidos SAP a Drive
  rawSapText: string = '';
  uploading: boolean = false;
  readonly GOOGLE_URL = GOOGLE_SHEETS_WEB_APP_URL;

  // 2. Consola de Pedidos y Rolls (Web)
  loadingOrders: boolean = false;
  isSyncing: boolean = false;
  rawOrders: any[] = [];
  localesGroup: any[] = [];
  selectedLocalGroup: any = null;
  activeTabOrders: string = 'pendientes'; // 'pendientes' | 'rolls'
  activeRollsList: string[] = [];
  selectedRollToInspect: string = '';
  rollStatuses: { [rollName: string]: PickingRollStatus } = {};
  loadingRollStatuses: boolean = false;
  private rollClosures: { [rollName: string]: PickingRollClosure } = {};
  private rollStatusEpoch = 0;
  private rollClosureUnsubscribe: (() => void) | null = null;
  private watchedRollGroupCode = '';
  private rollStatusRefreshTimer: ReturnType<typeof setTimeout> | null = null;

  // Inputs locales por producto
  pickedAmounts: { [rowIndex: number]: number } = {};
  selectedRolls: { [rowIndex: number]: string } = {};
  editedPickedAmounts: { [rowIndex: number]: number } = {};
  private updatingPickRows = new Set<number>();
  private pendingPickSyncs = 0;
  localDictionary: { [code: string]: string } = {};

  // Lista de inventario
  products: Product[] = [];

  chartInstance: any;
  private productsSub!: Subscription;

  constructor() {
    addIcons({
      searchOutline, cube, warning, person,
      trendingUp, arrowUp, arrowDown, downloadOutline, cloudUploadOutline,
      storefrontOutline, arrowBackOutline, checkmarkCircleOutline,
      copyOutline, documentTextOutline, syncOutline, gridOutline,
      fileTrayFullOutline, layersOutline, arrowForwardOutline,
      chevronUpOutline, chevronDownOutline, peopleOutline,
      personAddOutline, shieldCheckmarkOutline
    });
  }

  ionViewWillEnter() {
    // Stock, ubicación y códigos provienen exclusivamente de Google Sheets.
    if (this.productsSub) this.productsSub.unsubscribe();
    this.productsSub = this.inventorySvc.inventory$.subscribe(products => {
      this.products = products;
      this.acopioBySap = new Map(
        products.map(product => [this.normalizeSap(product.sap), product])
      );
      this.totalStock = products.reduce((sum, p) => sum + Number(p.stock || 0), 0);
      this.rebuildStockAlerts();
      this.lowStockItems = this.stockAlerts.length;
    });
    void this.inventorySvc.loadInventory(false).catch(error => {
      console.error('No se pudo cargar el inventario del Backoffice desde Google Sheets', error);
      this.firebaseSvc.utilsSvc.presentToast({
        message: 'No se pudo actualizar el inventario desde Google Sheets.',
        color: 'danger', duration: 3500, position: 'middle'
      });
    });
    // Cada pestaña carga únicamente lo que necesita. Antes el Backoffice abría
    // inventario, movimientos, pedidos, DarkStore y usuarios al mismo tiempo.
    if (this.activeSection === 'overview') {
      void this.loadMovements();
      void this.fetchOrdersAndLocalesFromDrive();
    } else if (this.activeSection === 'orders') {
      void this.fetchOrdersAndLocalesFromDrive();
    } else if (this.activeSection === 'darkstoreStock') {
      void this.loadDarkStoreStock(false);
    } else if (this.activeSection === 'replenishment') {
      void this.loadReplenishmentAnalysis(false);
    } else if (this.activeSection === 'users' && this.isAdmin) {
      void this.loadUsers();
    }
  }

  ionViewWillLeave() {
    if (this.productsSub) this.productsSub.unsubscribe();
    if (this.chartInstance) this.chartInstance.destroy();
    this.stopWatchingRollClosures();
  }

  ngOnDestroy() {
    this.ionViewWillLeave();
  }

  async loadMovements(): Promise<void> {
    const thirtyDaysAgo = Date.now() - (30 * 24 * 60 * 60 * 1000);
    try {
      const { CapacitorHttp } = await import('@capacitor/core');
      const response = await CapacitorHttp.get({ url: `${this.GOOGLE_URL}?action=getMovements&limit=2000` });
      if (response.status < 200 || response.status >= 300) {
        throw new Error(`HTTP ${response.status}`);
      }

      const responseData = typeof response.data === 'string' ? JSON.parse(response.data) : response.data;
      const allMovements = Array.isArray(responseData)
        ? responseData
        : Array.isArray(responseData?.movements)
          ? responseData.movements
          : [];
      const recentMovements = allMovements
        .map((movement: any) => ({ ...movement, date: this.toMovementTimestamp(movement.date) }))
        .filter((movement: any) => this.toMovementTimestamp(movement.date) >= thirtyDaysAgo)
        .sort((a: any, b: any) => this.toMovementTimestamp(b.date) - this.toMovementTimestamp(a.date));

      this.dashboardMovements = recentMovements;
      this.recentMovements = recentMovements.slice(0, 5);
      this.calculateTopStats(recentMovements);
      this.generateChart(recentMovements);
    } catch (error) {
      console.error('Error cargando movimientos desde Google Sheets', error);
      this.dashboardMovements = [];
      this.recentMovements = [];
      this.calculateTopStats([]);
    }
  }

  private toMovementTimestamp(value: unknown): number {
    const numericValue = Number(value);
    if (Number.isFinite(numericValue) && String(value ?? '').trim() !== '') return numericValue;
    const parsedDate = Date.parse(String(value ?? ''));
    return Number.isFinite(parsedDate) ? parsedDate : 0;
  }

  get pendingOrdersCount(): number {
    return this.localesGroup.reduce((total, local) => total + this.getPendingItemsCount(local.items || []), 0);
  }

  get filteredProducts(): Product[] {
    const query = this.inventorySearch.trim().toLowerCase();
    if (!query) return this.products;
    return this.products.filter(product =>
      product.name?.toLowerCase().includes(query) ||
      String(product.sap || '').toLowerCase().includes(query) ||
      String(product.ean || '').toLowerCase().includes(query) ||
      String(product.dun14 || '').toLowerCase().includes(query) ||
      product.location?.toLowerCase().includes(query)
    );
  }

  get filteredDarkStoreItems(): DarkStoreStockItem[] {
    const items = this.darkStoreBatch?.items || [];
    const query = this.darkStoreSearch.trim().toLowerCase();
    if (!query) return items;
    return items.filter(item =>
      item.description.toLowerCase().includes(query) ||
      item.sap.toLowerCase().includes(query) ||
      item.localCode.toLowerCase().includes(query) ||
      item.section.toLowerCase().includes(query)
    );
  }

  get matchedDarkStoreItemsCount(): number {
    return (this.darkStoreBatch?.items || [])
      .filter(item => this.acopioBySap.has(this.normalizeSap(item.sap))).length;
  }

  get unmatchedDarkStoreItemsCount(): number {
    return Math.max(0, (this.darkStoreBatch?.items.length || 0) - this.matchedDarkStoreItemsCount);
  }

  get filteredStockAlerts(): ReplenishmentAlert[] {
    const query = this.replenishmentSearch.trim().toLowerCase();
    return this.stockAlerts.filter(alert => {
      const matchesSeverity = this.replenishmentFilter === 'all' ||
        (this.replenishmentFilter === 'darkstore-break'
          ? alert.darkStoreBreak
          : alert.acopioSeverity === this.replenishmentFilter);
      const matchesSource = this.replenishmentSourceFilter === 'all' || alert.sourceStatus === this.replenishmentSourceFilter;
      const matchesQuery = !query ||
        alert.name.toLowerCase().includes(query) ||
        alert.sap.toLowerCase().includes(query) ||
        alert.location.toLowerCase().includes(query);
      return matchesSeverity && matchesSource && matchesQuery;
    });
  }

  get criticalStockAlertsCount(): number {
    return this.stockAlerts.filter(alert => alert.acopioSeverity === 'critical').length;
  }

  get replenishmentStockAlertsCount(): number {
    return this.stockAlerts.filter(alert => alert.acopioSeverity === 'replenishment').length;
  }

  get darkStoreBreakAlertsCount(): number {
    return this.stockAlerts.filter(alert => alert.darkStoreBreak).length;
  }

  get availableForReplenishmentCount(): number {
    return this.stockAlerts.filter(alert => alert.sourceStatus === 'available').length;
  }

  get alertsWithTransitCount(): number {
    return this.stockAlerts.filter(alert => Number(alert.darkStoreTransit || 0) > 0).length;
  }

  get coveredStockAlertsCount(): number {
    return this.stockAlerts.filter(alert =>
      Number(alert.darkStoreStock || 0) > 0 || Number(alert.darkStoreTransit || 0) > 0
    ).length;
  }

  get replenishmentCoveragePercent(): number {
    return this.stockAlerts.length > 0
      ? Math.round((this.coveredStockAlertsCount / this.stockAlerts.length) * 100)
      : 100;
  }

  get topAlertLocations(): ReplenishmentLocationSummary[] {
    return this.replenishmentAlertSvc.summarizeLocations(this.stockAlerts, 6);
  }

  getDarkStoreStockForProduct(product: Product): DarkStoreStockItem | null {
    return this.darkStoreBySap.get(this.normalizeSap(product.sap)) || null;
  }

  getAcopioProductForDarkStoreItem(item: DarkStoreStockItem): Product | null {
    return this.acopioBySap.get(this.normalizeSap(item.sap)) || null;
  }

  trackByProduct(_index: number, product: Product): string {
    return String(product.id || product.sap);
  }

  trackByOrder(index: number, item: any): string {
    return String(item?.rowIndex || `${item?.docCompra || ''}_${item?.pos || ''}_${index}`);
  }

  trackByLocal(_index: number, local: any): string {
    return String(local?.codigo || `${local?.ce || ''}_${local?.proveedor || ''}`);
  }

  trackByRoll(_index: number, rollName: string): string {
    return rollName;
  }

  trackByDarkStoreItem(_index: number, item: DarkStoreStockItem): string {
    return `${item.localCode}|${item.snapshotDate}|${item.sap}`;
  }

  trackByImport(_index: number, item: DarkStoreStockImportSummary): string {
    return item.importId;
  }

  trackByUser(_index: number, user: ManagedUser): string {
    return user.documentId || user.uid;
  }

  trackByMovement(index: number, movement: any): string {
    return `${movement?.date || ''}|${movement?.sap || ''}|${movement?.type || ''}|${index}`;
  }

  trackByStockAlert(_index: number, alert: ReplenishmentAlert): string {
    return alert.id;
  }

  trackByAlertLocation(_index: number, location: ReplenishmentLocationSummary): string {
    return location.location;
  }

  async loadReplenishmentAnalysis(forceRefresh = false): Promise<void> {
    if (this.loadingReplenishment) return;
    this.loadingReplenishment = true;
    this.replenishmentLoadError = '';

    let inventoryFailed = false;
    let darkStoreFailed = false;
    const [, darkStoreBatch] = await Promise.all([
      this.inventorySvc.loadInventory(forceRefresh).catch(error => {
        console.warn('No se pudo actualizar el stock de acopio para Quiebres', error);
        inventoryFailed = true;
        return this.products;
      }),
      this.darkStoreStockSvc.loadLatest(forceRefresh).catch(error => {
        console.warn('No se pudo actualizar Stock DarkStore para Quiebres', error);
        darkStoreFailed = true;
        return this.darkStoreStockSvc.getCurrentBatch();
      })
    ]);

    this.darkStoreBatch = darkStoreBatch;
    this.rebuildDarkStoreLookup();

    if (inventoryFailed && this.products.length === 0) {
      this.replenishmentLoadError = 'No se pudo leer el stock del pasillo de acopio.';
    } else if (darkStoreFailed) {
      this.replenishmentLoadError = 'Las alertas del pasillo están disponibles, pero Stock DarkStore no pudo actualizarse.';
    }

    this.rebuildStockAlerts();
    this.loadingReplenishment = false;
  }

  setReplenishmentFilter(filter: ReplenishmentFilter): void {
    this.replenishmentFilter = filter;
  }

  async loadDarkStoreStock(forceRefresh = true): Promise<void> {
    if (this.loadingDarkStoreStock) return;
    this.loadingDarkStoreStock = true;
    this.darkStoreLoadError = '';
    this.darkStoreHistoryError = '';
    try {
      this.darkStoreBatch = await this.darkStoreStockSvc.loadLatest(forceRefresh);
      this.rebuildDarkStoreLookup();
      try {
        this.darkStoreImports = await this.darkStoreStockSvc.loadHistory(30);
      } catch (historyError) {
        console.warn('No se pudo cargar el historial de Stock DarkStore', historyError);
        this.darkStoreHistoryError = 'El stock actual se cargó, pero no fue posible actualizar el historial.';
      }
    } catch (error: any) {
      console.warn('No se pudo cargar Stock DarkStore', error);
      this.darkStoreBatch = this.darkStoreStockSvc.getCurrentBatch();
      this.rebuildDarkStoreLookup();
      this.darkStoreLoadError = error?.message || 'No se pudo leer la hoja Stock DarkStore.';
    } finally {
      this.loadingDarkStoreStock = false;
    }
  }

  async onDarkStoreFileSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    if (/\.xlsx?$/i.test(file.name)) {
      this.firebaseSvc.utilsSvc.presentToast({
        message: 'Exporta el reporte desde Excel como TXT, CSV o TSV antes de cargarlo.',
        color: 'warning', duration: 4000, position: 'middle'
      });
      return;
    }
    if (!/\.(txt|csv|tsv)$/i.test(file.name)) {
      this.firebaseSvc.utilsSvc.presentToast({
        message: 'Selecciona un archivo TXT, CSV o TSV exportado desde SAP o Excel.',
        color: 'warning', duration: 3500, position: 'middle'
      });
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      this.firebaseSvc.utilsSvc.presentToast({
        message: 'El archivo supera el máximo de 10 MB.',
        color: 'warning', duration: 3000, position: 'middle'
      });
      return;
    }

    try {
      this.darkStoreFileName = file.name;
      this.rawDarkStoreText = await this.readDarkStoreTextFile(file);
      this.previewDarkStoreReport();
    } catch (error) {
      console.error('No se pudo leer el archivo DarkStore', error);
      this.firebaseSvc.utilsSvc.presentToast({
        message: 'No se pudo leer el archivo seleccionado.',
        color: 'danger', duration: 3000, position: 'middle'
      });
    }
  }

  previewDarkStoreReport(): void {
    if (!this.rawDarkStoreText.trim()) {
      this.darkStorePreview = null;
      return;
    }
    this.darkStorePreview = this.darkStoreStockSvc.parseReport(
      this.rawDarkStoreText,
      this.darkStoreFileName || 'reporte-pegado.txt'
    );
  }

  onDarkStoreTextChanged(): void {
    this.darkStorePreview = null;
  }

  clearDarkStoreImport(): void {
    this.rawDarkStoreText = '';
    this.darkStoreFileName = '';
    this.darkStorePreview = null;
  }

  async uploadDarkStoreStock(): Promise<void> {
    if (!this.darkStorePreview || this.darkStorePreview.items.length === 0 || this.darkStorePreview.issues.length > 0) return;
    const user = this.firebaseSvc.utilsSvc.getFromLocalStorage('user') as User | null;
    this.uploadingDarkStoreStock = true;
    try {
      this.darkStoreBatch = await this.darkStoreStockSvc.uploadSnapshot(
        this.darkStorePreview,
        user?.name || user?.email || 'Backoffice'
      );
      this.rebuildDarkStoreLookup();
      try {
        this.darkStoreImports = await this.darkStoreStockSvc.loadHistory(30);
        this.darkStoreHistoryError = '';
      } catch (historyError) {
        console.warn('La carga se guardó, pero no se pudo refrescar el historial.', historyError);
        this.darkStoreHistoryError = 'La carga fue guardada, pero el historial no pudo actualizarse en pantalla.';
      }
      const savedRows = this.darkStorePreview.items.length;
      this.clearDarkStoreImport();
      this.darkStoreLoadError = '';
      this.firebaseSvc.utilsSvc.presentToast({
        message: `Stock DarkStore guardado en Google Sheets: ${savedRows} SKU.`,
        color: 'success', duration: 4000, position: 'middle'
      });
    } catch (error: any) {
      this.firebaseSvc.utilsSvc.presentToast({
        message: error?.message || 'No se pudo guardar el Stock DarkStore en Google Sheets.',
        color: 'danger', duration: 5000, position: 'middle'
      });
    } finally {
      this.uploadingDarkStoreStock = false;
    }
  }

  formatDarkStoreDate(value: string | undefined): string {
    const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return match ? `${match[3]}/${match[2]}/${match[1]}` : 'Sin carga';
  }

  private rebuildDarkStoreLookup(): void {
    this.darkStoreBySap = new Map(
      (this.darkStoreBatch?.items || []).map(item => [this.normalizeSap(item.sap), item])
    );
    this.rebuildStockAlerts();
  }

  private rebuildStockAlerts(): void {
    this.stockAlerts = this.replenishmentAlertSvc.buildAlerts(this.products, this.darkStoreBatch);
  }

  private async readDarkStoreTextFile(file: File): Promise<string> {
    const buffer = await file.arrayBuffer();
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch {
      return new TextDecoder('windows-1252').decode(buffer);
    }
  }

  switchSection(section: AdminSection) {
    if (section === 'users' && !this.isAdmin) return;
    this.activeSection = section;
    if (section === 'overview') {
      setTimeout(() => this.generateChart(this.dashboardMovements));
      if (this.dashboardMovements.length === 0) void this.loadMovements();
      if (this.rawOrders.length === 0) void this.fetchOrdersAndLocalesFromDrive();
    }
    if (section === 'orders' && this.rawOrders.length === 0) void this.fetchOrdersAndLocalesFromDrive();
    if (section === 'users' && this.users.length === 0) void this.loadUsers();
    if (section === 'darkstoreStock') void this.loadDarkStoreStock(false);
    if (section === 'replenishment') void this.loadReplenishmentAnalysis(false);
  }

  get isAdmin(): boolean {
    const user = this.firebaseSvc.utilsSvc.getFromLocalStorage('user') as User | null;
    return user?.role === 'admin';
  }

  get currentUserUid(): string {
    const user = this.firebaseSvc.utilsSvc.getFromLocalStorage('user') as User | null;
    return user?.uid || '';
  }

  isPositiveMovement(movement: any): boolean {
    return movement.type === 'inbound' || movement.type === 'ajuste_positivo';
  }

  getOrderProgress(items: any[]): number {
    if (!items?.length) return 0;
    return Math.round(((items.length - this.getPendingItemsCount(items)) / items.length) * 100);
  }

  async loadUsers(): Promise<void> {
    if (!this.ensureAdmin()) return;

    this.loadingUsers = true;
    try {
      const snapshot = await this.firebaseSvc.getManagedUsers();
      this.users = snapshot.docs
        .map(userDoc => {
          const data = userDoc.data() as Partial<User> & { role?: UserRole | 'operator' };
          return {
            documentId: userDoc.id,
            uid: data.uid || userDoc.id,
            email: data.email || '',
            name: data.name || data.email?.split('@')[0] || 'Usuario sin nombre',
            role: data.role
          } as ManagedUser;
        })
        .sort((a, b) => a.name.localeCompare(b.name));
    } catch (error: any) {
      console.error(error);
      this.firebaseSvc.utilsSvc.presentToast({
        message: error.message || 'No se pudieron cargar los usuarios.',
        color: 'danger', duration: 3000, position: 'middle'
      });
    } finally {
      this.loadingUsers = false;
    }
  }

  async createUser(): Promise<void> {
    if (!this.ensureAdmin() || this.creatingUser) return;

    const name = this.newUser.name.trim();
    const email = this.newUser.email.trim();
    if (!name || !email || this.newUser.password.length < 6) {
      this.firebaseSvc.utilsSvc.presentToast({
        message: 'Completa nombre, correo y una contraseña de al menos 6 caracteres.',
        color: 'warning', duration: 3000, position: 'middle'
      });
      return;
    }

    this.creatingUser = true;
    try {
      const createdUser = await this.firebaseSvc.createManagedUser({
        name,
        email,
        password: this.newUser.password,
        role: this.newUser.role
      });
      this.users = [
        ...this.users,
        { ...createdUser, documentId: createdUser.uid }
      ].sort((a, b) => a.name.localeCompare(b.name));
      this.newUser = { name: '', email: '', password: '', role: 'movilizador' };
      this.firebaseSvc.utilsSvc.presentToast({
        message: `Usuario ${createdUser.name} creado correctamente.`,
        color: 'success', duration: 3000, position: 'middle'
      });
    } catch (error: any) {
      console.error(error);
      this.firebaseSvc.utilsSvc.presentToast({
        message: this.getUserManagementError(error),
        color: 'danger', duration: 3500, position: 'middle'
      });
    } finally {
      this.creatingUser = false;
    }
  }

  async updateUserRole(user: ManagedUser, event: Event): Promise<void> {
    if (!this.ensureAdmin()) return;

    const select = event.target as HTMLSelectElement;
    const role = select.value as UserRole;
    if (!['admin', 'backoffice', 'movilizador'].includes(role)) return;

    const currentUser = this.firebaseSvc.utilsSvc.getFromLocalStorage('user') as User | null;
    if (user.uid === currentUser?.uid) {
      this.firebaseSvc.utilsSvc.presentToast({
        message: 'No puedes cambiar tu propio rol desde esta sesión.',
        color: 'warning', duration: 3000, position: 'middle'
      });
      select.value = this.getManagedRole(user.role);
      return;
    }

    const previousRole = user.role;
    this.updatingUserId = user.documentId;
    try {
      await this.firebaseSvc.updateManagedUserRole(user.documentId, role);
      user.role = role;
      this.firebaseSvc.utilsSvc.presentToast({
        message: `Rol de ${user.name} actualizado a ${this.getRoleLabel(role)}.`,
        color: 'success', duration: 2500, position: 'middle'
      });
    } catch (error: any) {
      user.role = previousRole;
      select.value = this.getManagedRole(previousRole);
      console.error(error);
      this.firebaseSvc.utilsSvc.presentToast({
        message: error.message || 'No se pudo actualizar el rol.',
        color: 'danger', duration: 3000, position: 'middle'
      });
    } finally {
      this.updatingUserId = '';
    }
  }

  getManagedRole(role: ManagedUser['role']): UserRole | '' {
    return role === 'admin' || role === 'backoffice' || role === 'movilizador' ? role : '';
  }

  getRoleLabel(role: ManagedUser['role']): string {
    const labels: Record<string, string> = {
      admin: 'Administrador',
      backoffice: 'Backoffice',
      movilizador: 'Movilizador',
      operator: 'Rol legado'
    };
    return role ? labels[role] || 'Sin rol' : 'Sin rol';
  }

  private ensureAdmin(): boolean {
    if (this.isAdmin) return true;
    this.firebaseSvc.utilsSvc.presentToast({
      message: 'Solo un administrador puede gestionar usuarios.',
      color: 'danger', duration: 3000, position: 'middle'
    });
    return false;
  }

  private getUserManagementError(error: any): string {
    const messages: Record<string, string> = {
      'auth/email-already-in-use': 'Ya existe un usuario con ese correo.',
      'auth/invalid-email': 'El correo ingresado no es válido.',
      'auth/weak-password': 'La contraseña debe tener al menos 6 caracteres.'
    };
    return messages[error?.code] || error?.message || 'No se pudo crear el usuario.';
  }

  calculateTopStats(movements: any[]) {
    if (!movements.length) {
      this.topOperator = 'Sin registros';
      this.topProduct = 'Sin registros';
      return;
    }

    const opCount: any = {};
    const prodCount: any = {};
    const thirtyDaysAgo = Date.now() - (30 * 24 * 60 * 60 * 1000);
    const recent = movements.filter(m => m.date > thirtyDaysAgo);

    recent.forEach(m => {
      opCount[m.userName] = (opCount[m.userName] || 0) + 1;
      if (m.type === 'outbound') {
        prodCount[m.productName] = (prodCount[m.productName] || 0) + m.amount;
      }
    });

    const topOp = Object.keys(opCount).sort((a, b) => opCount[b] - opCount[a])[0];
    const topPr = Object.keys(prodCount).sort((a, b) => prodCount[b] - prodCount[a])[0];

    this.topOperator = topOp ? topOp.split('@')[0] : 'Sin datos';
    this.topProduct = topPr ? topPr : 'Sin salidas recientes';
  }

  generateChart(movements: any[]) {
    const canvas = document.getElementById('adminChart') as HTMLCanvasElement;
    if (!canvas) return;
    if (this.chartInstance) this.chartInstance.destroy();

    const labels: string[] = [];
    const inData: number[] = [];
    const outData: number[] = [];

    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      labels.push(d.toLocaleDateString('es-CL', { day: '2-digit', month: 'short' }));

      const movsDelDia = movements.filter((m: any) => {
        const movDate = new Date(m.date);
        return movDate.getDate() === d.getDate() && movDate.getMonth() === d.getMonth();
      });

      let sumIn = 0; let sumOut = 0;
      movsDelDia.forEach((m: any) => {
        if (this.isPositiveMovement(m)) sumIn += Number(m.amount || 0);
        if (!this.isPositiveMovement(m)) sumOut += Number(m.amount || 0);
      });

      inData.push(sumIn);
      outData.push(sumOut);
    }

    Chart.defaults.color = '#718096';

    this.chartInstance = new Chart(canvas, {
      type: 'line',
      data: {
        labels: labels,
        datasets: [
          {
            label: 'Recepción (+)', data: inData,
            borderColor: '#14b88a', backgroundColor: 'rgba(20, 184, 138, 0.08)',
            fill: true, tension: 0.4, borderWidth: 2.5, pointRadius: 2, pointHoverRadius: 5
          },
          {
            label: 'Picking (-)', data: outData,
            borderColor: '#f05a67', backgroundColor: 'rgba(240, 90, 103, 0.06)',
            fill: true, tension: 0.4, borderWidth: 2.5, pointRadius: 2, pointHoverRadius: 5
          }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          y: { beginAtZero: true, border: { display: false }, grid: { color: 'rgba(148, 163, 184, 0.16)' }, ticks: { precision: 0 } },
          x: { border: { display: false }, grid: { display: false } }
        }
      }
    });
  }

  // =========================================================================
  // CARGA MASIVA DE PEDIDOS A DRIVE
  // =========================================================================

  parseAndUploadOrders() {
    if (!this.rawSapText.trim()) return;

    const lines = this.rawSapText.split('\n');
    const parsedOrders: any[] = [];

    lines.forEach(line => {
      const trimmed = line.trim();

      if (!trimmed || trimmed.includes('Doc.compr') || trimmed.includes('Documento') || trimmed.includes('Repartos') || trimmed.includes('---') || trimmed.startsWith('*')) {
        return;
      }

      let cols: string[] = [];

      if (trimmed.includes('|')) {
        cols = trimmed.split('|').map(c => c.trim());
        if (cols.length > 0 && cols[0] === '') cols.shift();
        if (cols.length > 0 && cols[cols.length - 1] === '') cols.pop();
      } else if (trimmed.includes('\t')) {
        cols = trimmed.split('\t').map(c => c.trim());
      } else {
        cols = trimmed.split(/\s{2,}/).map(c => c.trim());
      }

      if (cols.length >= 7 && /^\d{8,10}$/.test(cols[0])) {
        parsedOrders.push({
          docCompra: cols[0],
          ce: cols[1] || '',
          pos: cols[2] || '',
          proveedor: cols[3] || '',
          articulo: cols[4] || '',
          textoBreve: cols[5] || '',
          ump: cols[6] || '',
          ctdReparto: Number(cols[7]) || 0,
          ctdEntr: Number(cols[8]) || 0,
          salida: Number(cols[9]) || 0,
          ctdEM: Number(cols[10]) || 0,
          fePedido: this.formatSapDate(cols[11]),
          feEntrega: this.formatSapDate(cols[12])
        });
      }
    });

    if (parsedOrders.length === 0) {
      this.firebaseSvc.utilsSvc.presentToast({
        message: 'No se encontraron registros de pedidos válidos en el texto.',
        color: 'warning', duration: 3000, position: 'middle'
      });
      return;
    }

    this.uploading = true;

    import('@capacitor/core').then(({ CapacitorHttp }) => {
      CapacitorHttp.post({
        url: this.GOOGLE_URL,
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        data: {
          action: 'upload_orders',
          clearPrevious: false,
          orders: parsedOrders
        }
      }).then(() => {
        this.uploading = false;
        this.rawSapText = '';
        this.firebaseSvc.utilsSvc.presentToast({
          message: `¡Éxito! Se agregaron ${parsedOrders.length} posiciones de pedidos en Drive.`,
          color: 'success', duration: 3500, position: 'middle'
        });
        this.fetchOrdersAndLocalesFromDrive();
      }).catch(err => {
        this.uploading = false;
        console.error('Error enviando a Sheets:', err);
        this.firebaseSvc.utilsSvc.presentToast({
          message: 'Error de red al enviar a Google Sheets.',
          color: 'danger', duration: 3500, position: 'middle'
        });
      });
    });
  }

  formatSapDate(val: string): string {
    if (!val) return '';
    if (val.includes('.') || val.includes('/')) return val;
    const num = Number(val);
    if (!isNaN(num) && num > 30000) {
      const date = new Date((num - (25567 + 2)) * 86400 * 1000);
      return date.toLocaleDateString('es-CL');
    }
    return val;
  }

  // =========================================================================
  // CONSOLA DE PEDIDOS & ROLLS (WEB)
  // =========================================================================

  async fetchOrdersAndLocalesFromDrive() {
    if (this.loadingOrders) return;
    this.loadingOrders = true;
    try {
      const { CapacitorHttp } = await import('@capacitor/core');
      const cacheBuster = Date.now();

      const localesRequest = CapacitorHttp.get({
        url: `${this.GOOGLE_URL}?action=getLocales&_=${cacheBuster}`
      }).catch(error => {
        console.warn('Error al cargar locales de Drive', error);
        return null;
      });

      // Reutiliza el inventario central en caché y evita descargarlo por segunda vez.
      const [response, inventoryData, localesResponse] = await Promise.all([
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
      const data = typeof response.data === 'string' ? JSON.parse(response.data) : response.data;
      const inventoryLookupCompleted = Array.isArray(inventoryData);
      const inventoryBySap = new Map<string, AdminPickingInventoryDetails>();

      if (Array.isArray(inventoryData)) {
        inventoryData.forEach(inventoryItem => {
          const sap = this.normalizeSap(inventoryItem.sap);
          if (!sap) return;
          const location = String(inventoryItem.location || '').trim();
          const unitsPerBox = Number(inventoryItem.unitsPerBox);
          const stock = Number(inventoryItem.stock);
          inventoryBySap.set(sap, {
            location,
            stock: Number.isFinite(stock) ? stock : 0,
            unitsPerBox: Number.isFinite(unitsPerBox) && unitsPerBox > 0 ? unitsPerBox : null,
            hasAssignedLocation: this.isAssignedInventoryLocation(location)
          });
        });
      }

      const latestOrderVersions = Array.isArray(data) ? this.getLatestOrderVersions(data) : [];
      this.rawOrders = latestOrderVersions
        .map((item: any) => ({
          ...item,
          inventory: inventoryBySap.get(this.normalizeSap(item.articulo)) || null,
          inventoryLookupCompleted
        }));

      this.rawOrders.forEach(item => {
        const remainingAmount = this.getPendingAmount(item);
        const currentAmount = Number(this.pickedAmounts[item.rowIndex]);
        if (!Number.isFinite(currentAmount) || currentAmount <= 0 || currentAmount > remainingAmount) {
          this.pickedAmounts[item.rowIndex] = remainingAmount || 1;
        }
      });

      this.groupOrdersByLocal();
    } catch (error) {
      console.error('Error al sincronizar pedidos de Drive:', error);
    } finally {
      this.loadingOrders = false;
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
    this.activeTabOrders = 'pendientes';
    this.selectedRollToInspect = '';
    this.rollStatuses = {};
    this.rollClosures = {};
    this.updateActiveRollsForSelectedLocal();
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
    const value = event.target ? event.target.value : event.detail?.value;

    if (value === 'NEW_ROLL') {
      const newRollName = this.getNextRollName();

      if (!this.activeRollsList.includes(newRollName)) {
        this.activeRollsList.push(newRollName);
      }

      this.rollStatuses[newRollName] = 'picking';
      this.selectedRolls[rowIndex] = newRollName;
      this.firebaseSvc.utilsSvc.presentToast({
        message: `Se ha creado el ${newRollName}`,
        color: 'primary', duration: 2000, position: 'top'
      });
    }
  }

  getPendingItems(items: any[]): any[] {
    return (items || []).filter(item => this.getPendingAmount(item) > 0);
  }

  getPendingItemsCount(items: any[]): number {
    return this.getPendingItems(items).length;
  }

  getPendingAmount(item: any): number {
    const requestedAmount = Math.max(0, Number(item?.ctdReparto) || 0);
    const pickedAmount = Math.max(0, Number(item?.ctdEntr) || 0);
    return Math.max(0, requestedAmount - pickedAmount);
  }

  hasPartialPicking(item: any): boolean {
    return Number(item?.ctdEntr || 0) > 0 && this.getPendingAmount(item) > 0;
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
        void this.syncClosedRollWithSheets(closure).catch(error => {
          console.warn(`La sincronización pendiente de ${rollName} todavía no pudo completarse.`, error);
        });
      }
    });
    this.loadingRollStatuses = false;
    this.ensurePendingItemsUseOpenRoll();
    if (detectedRemoteClosure && !this.loadingOrders) void this.fetchOrdersAndLocalesFromDrive();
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
      this.firebaseSvc.utilsSvc.presentToast({ message: 'Espera a que terminen los pickeos pendientes antes de cerrar el roll.', color: 'warning', duration: 2800, position: 'middle' });
      return;
    }
    const items = this.getRollCloseItems(rollName);
    if (items.length === 0) {
      this.firebaseSvc.utilsSvc.presentToast({ message: 'El roll todavía no contiene productos.', color: 'warning', duration: 2500, position: 'middle' });
      return;
    }

    if (!this.requiresRollUnitCorrection(rollName)) {
      const partialItems = this.getItemsInRoll(rollName).filter(item => this.getPendingAmount(item) > 0);
      if (partialItems.length > 0) {
        const firstItem = partialItems[0];
        this.firebaseSvc.utilsSvc.presentToast({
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
      this.firebaseSvc.utilsSvc.presentToast({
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
      const user = this.firebaseSvc.utilsSvc.getFromLocalStorage('user');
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
      this.firebaseSvc.utilsSvc.presentToast({
        message: error?.message || 'No se pudo cerrar el picking.',
        color: 'danger', duration: 4500, position: 'middle'
      });
      this.endPickSync();
      return;
    }

    try {
      if (!closure.sheetsSynced || closure.sheetsSyncVersion < 2) {
        await this.syncClosedRollWithSheets(closure);
      }
      this.firebaseSvc.utilsSvc.presentToast({
        message: wasAlreadyClosed
          ? `${rollName} ya estaba cerrado; no se descontó inventario nuevamente.`
          : (wasCorrected
            ? `${rollName} corregido. Se descontó la diferencia según sus unidades por caja.`
            : `${rollName} cerrado. Inventario ajustado correctamente.${closure.uncontrolledItems.length > 0 ? ` ${closure.uncontrolledItems.length} SKU sin control de stock no fueron descontados.` : ''}`),
        color: 'success', duration: 3500, position: 'middle'
      });
    } catch (error: any) {
      console.error('El inventario se ajustó, pero Sheets quedó pendiente', error);
      this.firebaseSvc.utilsSvc.presentToast({
        message: `${rollName} quedó cerrado y el stock fue descontado. ${error?.message || 'Google Sheets quedó incompleto.'} Se reintentará al volver a abrir el pedido.`,
        color: 'warning', duration: 6500, position: 'middle'
      });
    } finally {
      this.endPickSync();
      this.ensurePendingItemsUseOpenRoll();
    }
  }

  private async syncClosedRollWithSheets(closure: PickingRollClosure): Promise<void> {
    if (closure.movements.length === 0 || (closure.sheetsSynced && closure.sheetsSyncVersion >= 2)) return;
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
    this.products.forEach(product => {
      const stock = stockBySap.get(this.normalizeSap(product.sap));
      if (stock !== undefined) product.stock = stock;
    });
  }

  private normalizeSap(value: unknown): string {
    const raw = String(value ?? '').trim().toUpperCase();
    if (!raw) return '';
    return raw.replace(/\.0+$/, '').replace(/^0+(?=\d)/, '');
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

  private isAssignedInventoryLocation(value: unknown): boolean {
    const location = String(value ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLowerCase();
    if (!location) return false;
    return !['n/a', 'na', 'null', 'undefined', 'pendiente', 'por asignar', 'sin rack'].includes(location) &&
      !['sin asignar', 'sin assignar', 'sin ubicacion', 'no asignado', 'no asignada']
        .some(prefix => location.startsWith(prefix));
  }

  // =========================================================================
  // BOTONES DE EXTRACCIÓN Y COPIADO SAP A PORTAPAPELES
  // =========================================================================

  copyRollSaps() {
    if (!this.selectedRollToInspect) return;

    const items = this.getItemsInRoll(this.selectedRollToInspect);
    const saps = Array.from(new Set(items.map((i: any) => String(i.articulo).trim()))).filter(Boolean);

    if (saps.length === 0) {
      this.firebaseSvc.utilsSvc.presentToast({ message: 'No hay artículos SAP en este Roll', color: 'warning', duration: 2000, position: 'middle' });
      return;
    }

    const textToCopy = saps.join('\n');
    this.executeCopyToClipboard(textToCopy, `¡Copiados ${saps.length} códigos SAP del ${this.selectedRollToInspect}!`);
  }

  copyRollDocs() {
    if (!this.selectedRollToInspect) return;

    const items = this.getItemsInRoll(this.selectedRollToInspect);
    const docs = Array.from(new Set(items.map((i: any) => String(i.docCompra).trim()))).filter(Boolean);

    if (docs.length === 0) {
      this.firebaseSvc.utilsSvc.presentToast({ message: 'No hay Documentos de Compra en este Roll', color: 'warning', duration: 2000, position: 'middle' });
      return;
    }

    const textToCopy = docs.join('\n');
    this.executeCopyToClipboard(textToCopy, `¡Copiados ${docs.length} Documentos de Compra del ${this.selectedRollToInspect}!`);
  }

  private executeCopyToClipboard(text: string, successMessage: string) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => {
        this.firebaseSvc.utilsSvc.presentToast({ message: successMessage, color: 'success', duration: 2500, position: 'top' });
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
      this.firebaseSvc.utilsSvc.presentToast({ message: successMessage, color: 'success', duration: 2500, position: 'top' });
    } catch (e) {
      this.firebaseSvc.utilsSvc.presentToast({ message: 'No se pudo acceder al portapapeles', color: 'danger', duration: 2500, position: 'middle' });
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
      this.firebaseSvc.utilsSvc.presentToast({ message: 'Estamos verificando el estado de los rolls.', color: 'medium', duration: 1800, position: 'middle' });
      return;
    }

    if (this.isRollClosed(rollSelected) || this.isRollClosing(rollSelected)) {
      this.firebaseSvc.utilsSvc.presentToast({ message: `${rollSelected} ya está cerrado. Selecciona un roll en picking.`, color: 'warning', duration: 3000, position: 'middle' });
      return;
    }

    if (!Number.isInteger(amountToAdd) || amountToAdd <= 0) {
      this.firebaseSvc.utilsSvc.presentToast({ message: 'Ingresa una cantidad entera mayor a 0', color: 'warning', duration: 2500, position: 'middle' });
      return;
    }

    if (amountToAdd > remainingAmount) {
      this.firebaseSvc.utilsSvc.presentToast({ message: `Solo quedan ${remainingAmount} ${item.ump || 'UN'} pendientes`, color: 'danger', duration: 3000, position: 'middle' });
      return;
    }

    if (previousPickedAmount > 0 && previousRoll && rollSelected !== previousRoll) {
      this.selectedRolls[item.rowIndex] = previousRoll;
      this.firebaseSvc.utilsSvc.presentToast({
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
      this.firebaseSvc.utilsSvc.presentToast({ message: 'La cantidad debe ser un número entero mayor a 0. Para quitar todo, usa Despickear.', color: 'warning', duration: 3000, position: 'middle' });
      return;
    }

    if (amountToPick > Number(item.ctdReparto || 0)) {
      this.firebaseSvc.utilsSvc.presentToast({ message: `No puedes superar las ${item.ctdReparto} ${item.ump || 'UN'} solicitadas.`, color: 'danger', duration: 3000, position: 'middle' });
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
      this.firebaseSvc.utilsSvc.presentToast({ message: 'Estamos verificando el estado del roll.', color: 'medium', duration: 1800, position: 'middle' });
      return false;
    }

    if (this.isRollClosed(rollName) || this.isRollClosing(rollName)) {
      this.firebaseSvc.utilsSvc.presentToast({ message: `${rollName} está cerrado y ya no admite cambios.`, color: 'warning', duration: 2800, position: 'middle' });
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

      this.firebaseSvc.utilsSvc.presentToast({
        message: successMessage,
        color: 'success', duration: 2500, position: 'middle'
      });

    } catch (error: any) {
      console.error(error);
      if (!driveConfirmed) {
        item.roll = previousRoll;
        item.ctdEntr = previousPickedAmount;
        this.pickedAmounts[Number(item.rowIndex)] = this.getPendingAmount(item) || 1;
        this.firebaseSvc.utilsSvc.presentToast({
          message: operation === 'unpick'
            ? 'No se pudo despickear en Google Sheets. El producto permanece en el roll.'
            : operation === 'edit'
              ? 'No se pudo guardar el ajuste en Google Sheets. Se restauró la cantidad anterior.'
              : 'No se pudo sincronizar con Drive. El producto volvió a pendientes.',
          color: 'danger', duration: 3500, position: 'middle'
        });
      } else {
        this.firebaseSvc.utilsSvc.presentToast({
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

  // DESCARGA CSV DE INVENTARIO
  exportCSV() {
    if (this.products.length === 0) return;

    const headers = ['Articulo SAP', 'Descripcion/Producto', 'Codigo EAN', 'Codigo DUN14', 'Ubicacion Acopio', 'Stock Acopio (Unidades)', 'Unidades por Caja', 'Stock Acopio Equivalente (Cajas)', 'Stock DarkStore (Unidades)', 'Referencia UME/S SAP', 'Fecha Stock DarkStore'];

    const rows = this.products.map(p => {
      const unitsPerBox = p.unitsPerBox || 1;
      const boxesEquivalent = (p.stock / unitsPerBox).toFixed(1);
      const darkStoreItem = this.getDarkStoreStockForProduct(p);
      return [
        p.sap,
        `"${p.name.replace(/"/g, '""')}"`,
        p.ean,
        p.dun14 || '-',
        p.location,
        p.stock,
        unitsPerBox,
        boxesEquivalent,
        darkStoreItem?.stockFreeUse ?? 'Sin dato',
        darkStoreItem?.salesUom || darkStoreItem?.orderUom || '-',
        darkStoreItem?.snapshotDate || '-'
      ];
    });

    const csvContent = [
      headers.join(';'),
      ...rows.map(e => e.join(';'))
    ].join('\n');

    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');
    const dateStamp = new Date().toISOString().split('T')[0];

    link.setAttribute('href', url);
    link.setAttribute('download', `inventario_acopio_y_darkstore_${dateStamp}.csv`);
    document.body.appendChild(link);

    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }
}
