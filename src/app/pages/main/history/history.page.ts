import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { IonicModule } from '@ionic/angular';
import { FirebaseService } from 'src/app/services/firebase';
import { Utils } from 'src/app/services/utils';
import { SharedModule } from 'src/app/shared/shared-module';
import { Chart } from 'chart.js/auto';
import { BarcodeScanner, BarcodeFormat } from '@capacitor-mlkit/barcode-scanning';
import { addIcons } from 'ionicons';
import { NavScrollService } from 'src/app/services/nav-scroll.service';
import { GoogleSheetsDarkStoreStockService } from 'src/app/services/google-sheets-darkstore-stock.service';
import { DarkStoreStockBatch, DarkStoreStockImportSummary } from 'src/app/models/darkstore-stock.model';
import { GOOGLE_SHEETS_WEB_APP_URL } from 'src/app/services/google-sheets.config';
import {
  arrowDownOutline, arrowUpOutline, documentTextOutline, personCircleOutline,
  scanOutline, searchOutline, trendingUpOutline, trendingDownOutline,
  peopleOutline, pulseOutline, cubeOutline, locationOutline, timeOutline,
  storefrontOutline, calendarOutline, cloudOfflineOutline
} from 'ionicons/icons';

@Component({
  selector: 'app-history',
  templateUrl: './history.page.html',
  standalone: true,
  imports: [IonicModule, CommonModule, FormsModule, SharedModule]
})
export class HistoryPage implements OnInit, OnDestroy {

  firebaseSvc = inject(FirebaseService);
  utilsSvc = inject(Utils);
  private navScrollSvc = inject(NavScrollService);
  private darkStoreStockSvc = inject(GoogleSheetsDarkStoreStockService);
  private lastScrollTop = 0;
  private scrollDownStartTop = 0;

  loading: boolean = true;
  movements: any[] = [];
  searchQuery: string = '';
  movementFilter: 'all' | 'inbound' | 'outbound' | 'audit' = 'all';
  visibleMovementLimit: number = 60;
  chartInstance: any;
  darkStoreStockBatch: DarkStoreStockBatch | null = null;
  darkStoreImports: DarkStoreStockImportSummary[] = [];
  darkStoreStockUnavailable: boolean = false;
  private readonly MOVEMENTS_CACHE_KEY = 'darkstore_movements_cache_v2';
  private readonly MOVEMENTS_CACHE_MAX_AGE_MS = 12 * 60 * 60 * 1000;
  private movementsVersion = 0;
  private filteredCacheKey = '';
  private filteredCache: any[] = [];
  private chartRenderTimer: ReturnType<typeof setTimeout> | null = null;

  readonly GOOGLE_URL = GOOGLE_SHEETS_WEB_APP_URL;

  constructor() {
    addIcons({
      arrowDownOutline, arrowUpOutline, documentTextOutline, personCircleOutline,
      scanOutline, searchOutline, trendingUpOutline, trendingDownOutline,
      peopleOutline, pulseOutline, cubeOutline, locationOutline, timeOutline,
      storefrontOutline, calendarOutline, cloudOfflineOutline
    });
    this.restoreMovementsCache();
  }

  ngOnInit() { }
  ionViewWillEnter() {
    this.resetBottomNav();
    this.getMovements();
    void this.loadDarkStoreHistory();
  }

  ionViewWillLeave() {
    this.resetBottomNav();
  }

  ngOnDestroy(): void {
    if (this.chartRenderTimer) clearTimeout(this.chartRenderTimer);
    if (this.chartInstance) this.chartInstance.destroy();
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

  async getMovements() {
    // Si ya existe información, conservarla visible mientras se actualiza.
    this.loading = this.movements.length === 0;
    try {
      const { CapacitorHttp } = await import('@capacitor/core');
      const response = await CapacitorHttp.get({ url: `${this.GOOGLE_URL}?action=getMovements&limit=2000` });

      if (response.status !== 200) {
        this.utilsSvc.presentToast({
          message: `⚠️ Error de lectura Google Sheets (HTTP Status: ${response.status})`,
          duration: 6000,
          color: 'danger',
          position: 'top'
        });
        this.loading = false;
        return;
      }

      const data = typeof response.data === 'string' ? JSON.parse(response.data) : response.data;
      this.movements = data || [];
      this.movements.sort((a: any, b: any) => b.date - a.date);
      this.persistMovementsCache();
      this.movementsVersion += 1;
      this.filteredCacheKey = '';

      this.loading = false;
      setTimeout(() => this.generateChart(), 150);
    } catch (error: any) {
      console.error(error);
      if (this.movements.length === 0) {
        this.utilsSvc.presentToast({
          message: `No se pudo cargar el historial: ${error.message || 'sin conexión'}`,
          duration: 4500,
          color: 'danger',
          position: 'top'
        });
      }
      this.loading = false;
    }
  }

  // 1. MODIFICADO: Ahora incluye "location" para poder filtrar directo por el ID del rack
  get filteredMovements() {
    const query = this.searchQuery.toLowerCase().trim();
    const cacheKey = `${this.movementsVersion}|${this.movementFilter}|${query}`;
    if (cacheKey === this.filteredCacheKey) return this.filteredCache;

    this.filteredCacheKey = cacheKey;
    this.filteredCache = this.movements.filter((m: any) => {
      const matchesQuery = !query ||
        m.productName?.toLowerCase().includes(query) ||
        String(m.sap || '').toLowerCase().includes(query) ||
        String(m.ean || '').toLowerCase().includes(query) ||
        String(m.dun14 || '').toLowerCase().includes(query) ||
        m.userName?.toLowerCase().includes(query) ||
        m.location?.toLowerCase().includes(query);

      const matchesType = this.movementFilter === 'all' ||
        (this.movementFilter === 'inbound' && m.type === 'inbound') ||
        (this.movementFilter === 'outbound' && m.type === 'outbound') ||
        (this.movementFilter === 'audit' && this.isAuditMovement(m));

      return matchesQuery && matchesType;
    });
    return this.filteredCache;
  }

  get visibleMovements(): any[] {
    return this.filteredMovements.slice(0, this.visibleMovementLimit);
  }

  loadMoreMovements(event: any): void {
    this.visibleMovementLimit = Math.min(this.visibleMovementLimit + 60, this.filteredMovements.length);
    event?.target?.complete();
  }

  onHistorySearch(): void {
    this.visibleMovementLimit = 60;
    this.scheduleChartRender(180);
  }

  trackByMovement(index: number, movement: any): string {
    return `${movement?.date || ''}|${movement?.sap || ''}|${movement?.type || ''}|${index}`;
  }

  trackByImport(_index: number, stockImport: DarkStoreStockImportSummary): string {
    return stockImport.importId;
  }

  private async loadDarkStoreHistory(): Promise<void> {
    this.darkStoreStockUnavailable = false;
    const [latestBatch, imports] = await Promise.all([
      this.darkStoreStockSvc.loadLatest(false).catch(error => {
        console.warn('No se pudo cargar el último stock DarkStore en Historial', error);
        this.darkStoreStockUnavailable = true;
        return this.darkStoreStockSvc.getCurrentBatch();
      }),
      this.darkStoreStockSvc.loadHistory(8).catch(error => {
        console.warn('No se pudo cargar el historial de Stock DarkStore', error);
        this.darkStoreStockUnavailable = true;
        return [] as DarkStoreStockImportSummary[];
      })
    ]);

    this.darkStoreStockBatch = latestBatch;
    this.darkStoreImports = imports;
  }

  formatSnapshotDate(value: string | undefined): string {
    const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return match ? `${match[3]}/${match[2]}/${match[1]}` : 'Sin carga';
  }

  get inboundTotal(): number {
    return this.filteredMovements
      .filter(m => this.isPositiveMovement(m))
      .reduce((total, m) => total + Number(m.amount || 0), 0);
  }

  get outboundTotal(): number {
    return this.filteredMovements
      .filter(m => !this.isPositiveMovement(m))
      .reduce((total, m) => total + Number(m.amount || 0), 0);
  }

  get operatorCount(): number {
    return new Set(this.filteredMovements.map(m => m.userName).filter(Boolean)).size;
  }

  isPositiveMovement(movement: any): boolean {
    return movement.type === 'inbound' || movement.type === 'ajuste_positivo';
  }

  isAuditMovement(movement: any): boolean {
    return movement.type === 'ajuste_positivo' || movement.type === 'ajuste_negativo';
  }

  movementTypeLabel(movement: any): string {
    if (movement.type === 'ajuste_positivo') return 'Auditoría · Sobrante';
    if (movement.type === 'ajuste_negativo') return 'Auditoría · Faltante';
    return movement.type === 'inbound' ? 'Ingreso' : 'Egreso';
  }

  setMovementFilter(filter: 'all' | 'inbound' | 'outbound' | 'audit') {
    this.movementFilter = filter;
    this.visibleMovementLimit = 60;
    this.scheduleChartRender();
  }

  clearSearch() {
    this.searchQuery = '';
    this.visibleMovementLimit = 60;
    this.scheduleChartRender();
  }

  resetFilters() {
    this.searchQuery = '';
    this.movementFilter = 'all';
    this.visibleMovementLimit = 60;
    this.scheduleChartRender();
  }

  async scanToSearch() {
    const status = await BarcodeScanner.checkPermissions();
    if (status.camera !== 'granted') await BarcodeScanner.requestPermissions();
    try {
      const { barcodes } = await BarcodeScanner.scan({ formats: [BarcodeFormat.Ean13, BarcodeFormat.Ean8, BarcodeFormat.Itf, BarcodeFormat.Code128, BarcodeFormat.Code39] });
      if (barcodes.length > 0) {
        this.searchQuery = barcodes[0].displayValue;
        this.visibleMovementLimit = 60;
        this.scheduleChartRender();
      }
    } catch (error) { console.error(error); }
  }

  generateChart() {
    const canvas = document.getElementById('historyChart') as HTMLCanvasElement;
    if (!canvas) return;
    if (this.chartInstance) this.chartInstance.destroy();

    const labels: string[] = [];
    const inData: number[] = [];
    const outData: number[] = [];
    const dataToChart = this.filteredMovements;

    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      labels.push(d.toLocaleDateString('es-CL', { day: '2-digit', month: 'short' }));

      const movsDelDia = dataToChart.filter((m: any) => {
        const movDate = new Date(m.date);
        return movDate.getDate() === d.getDate() && movDate.getMonth() === d.getMonth();
      });

      let sumIn = 0; let sumOut = 0;

      // 2. MODIFICADO: Sumar los flujos de auditorías (ajuste_positivo y ajuste_negativo) a las barras
      movsDelDia.forEach((m: any) => {
        if (this.isPositiveMovement(m)) sumIn += Number(m.amount || 0);
        if (!this.isPositiveMovement(m)) sumOut += Number(m.amount || 0);
      });
      inData.push(sumIn); outData.push(sumOut);
    }

    this.chartInstance = new Chart(canvas, {
      type: 'bar',
      data: {
        labels: labels,
        datasets: [
          // 3. MODIFICADO: Ajustamos las etiquetas del gráfico para ser más descriptivos con la operación
          { label: 'Ingresos', data: inData, backgroundColor: '#14b88a', borderRadius: 7, borderSkipped: false, barPercentage: .68 },
          { label: 'Egresos', data: outData, backgroundColor: '#f05a67', borderRadius: 7, borderSkipped: false, barPercentage: .68 }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { intersect: false, mode: 'index' },
        plugins: { legend: { display: false } },
        scales: {
          x: { grid: { display: false }, border: { display: false }, ticks: { color: '#7a879d', font: { size: 10 } } },
          y: { beginAtZero: true, border: { display: false }, grid: { color: '#edf0f5' }, ticks: { color: '#8b98ad', font: { size: 10 }, precision: 0 } }
        }
      }
    });
  }

  private scheduleChartRender(delay = 0): void {
    if (this.chartRenderTimer) clearTimeout(this.chartRenderTimer);
    this.chartRenderTimer = setTimeout(() => {
      this.chartRenderTimer = null;
      this.generateChart();
    }, delay);
  }

  private restoreMovementsCache(): void {
    try {
      const cache = JSON.parse(localStorage.getItem(this.MOVEMENTS_CACHE_KEY) || 'null');
      const savedAt = Number(cache?.savedAt || 0);
      if (!Array.isArray(cache?.movements) || Date.now() - savedAt > this.MOVEMENTS_CACHE_MAX_AGE_MS) return;
      this.movements = cache.movements;
      this.movementsVersion += 1;
      this.loading = false;
    } catch {
      localStorage.removeItem(this.MOVEMENTS_CACHE_KEY);
    }
  }

  private persistMovementsCache(): void {
    try {
      localStorage.setItem(this.MOVEMENTS_CACHE_KEY, JSON.stringify({
        savedAt: Date.now(),
        movements: this.movements.slice(0, 1500)
      }));
    } catch (error) {
      console.warn('No se pudo conservar el historial localmente', error);
    }
  }
}
