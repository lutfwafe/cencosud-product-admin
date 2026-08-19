import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonicModule } from '@ionic/angular';
import { combineLatest, Subscription } from 'rxjs';
import { DarkStoreStockBatch } from 'src/app/models/darkstore-stock.model';
import { ReplenishmentAlert, ReplenishmentSourceStatus } from 'src/app/models/replenishment-alert.model';
import { Product } from 'src/app/models/product.model';
import { NavScrollService } from 'src/app/services/nav-scroll.service';
import { GoogleSheetsDarkStoreStockService } from 'src/app/services/google-sheets-darkstore-stock.service';
import { GoogleSheetsInventoryService } from 'src/app/services/google-sheets-inventory.service';
import { ReplenishmentAlertService } from 'src/app/services/replenishment-alert.service';
import { SharedModule } from 'src/app/shared/shared-module';
import { addIcons } from 'ionicons';
import {
  alertCircleOutline,
  arrowForwardOutline,
  cubeOutline,
  locationOutline,
  refreshOutline,
  searchOutline,
  storefrontOutline,
  swapHorizontalOutline,
  timeOutline
} from 'ionicons/icons';

type SeverityFilter = 'all' | 'critical' | 'replenishment' | 'darkstore-break';
type SourceFilter = 'all' | ReplenishmentSourceStatus;

@Component({
  selector: 'app-replenishment',
  templateUrl: './replenishment.page.html',
  styleUrls: ['./replenishment.page.scss'],
  standalone: true,
  imports: [IonicModule, CommonModule, FormsModule, SharedModule]
})
export class ReplenishmentPage implements OnInit, OnDestroy {
  private inventorySvc = inject(GoogleSheetsInventoryService);
  private darkStoreStockSvc = inject(GoogleSheetsDarkStoreStockService);
  private alertsSvc = inject(ReplenishmentAlertService);
  private navScrollSvc = inject(NavScrollService);
  private dataSubscription?: Subscription;
  private lastScrollTop = 0;

  products: Product[] = [];
  batch: DarkStoreStockBatch | null = null;
  alerts: ReplenishmentAlert[] = [];
  searchQuery = '';
  severityFilter: SeverityFilter = 'all';
  sourceFilter: SourceFilter = 'all';
  visibleLimit = 50;
  loading = false;
  refreshing = false;
  loadError = '';
  darkStoreUnavailable = false;

  constructor() {
    addIcons({
      alertCircleOutline,
      arrowForwardOutline,
      cubeOutline,
      locationOutline,
      refreshOutline,
      searchOutline,
      storefrontOutline,
      swapHorizontalOutline,
      timeOutline
    });
  }

  ngOnInit(): void {
    this.dataSubscription = combineLatest([
      this.inventorySvc.inventory$,
      this.darkStoreStockSvc.latest$
    ]).subscribe(([products, batch]) => {
      this.products = products;
      this.batch = batch;
      this.rebuildAlerts();
    });
  }

  ionViewWillEnter(): void {
    this.navScrollSvc.reset();
    void this.loadData(false);
  }

  ionViewWillLeave(): void {
    this.navScrollSvc.reset();
  }

  ngOnDestroy(): void {
    this.dataSubscription?.unsubscribe();
  }

  async loadData(forceRefresh: boolean): Promise<void> {
    if (this.refreshing) return;
    this.loading = this.products.length === 0;
    this.refreshing = forceRefresh;
    this.loadError = '';
    this.darkStoreUnavailable = false;

    let inventoryFailed = false;
    let darkStoreFailed = false;
    await Promise.all([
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

    if (inventoryFailed && this.products.length === 0) {
      this.loadError = 'No se pudo cargar el stock del pasillo de acopio.';
    }
    if (darkStoreFailed) {
      this.darkStoreUnavailable = true;
    }

    this.loading = false;
    this.refreshing = false;
  }

  get filteredAlerts(): ReplenishmentAlert[] {
    const query = this.searchQuery.trim().toLowerCase();
    return this.alerts.filter(alert => {
      const matchesSeverity = this.severityFilter === 'all' ||
        (this.severityFilter === 'darkstore-break'
          ? alert.darkStoreBreak
          : alert.acopioSeverity === this.severityFilter);
      const matchesSource = this.sourceFilter === 'all' || alert.sourceStatus === this.sourceFilter;
      const matchesQuery = !query ||
        alert.name.toLowerCase().includes(query) ||
        alert.sap.toLowerCase().includes(query) ||
        alert.location.toLowerCase().includes(query);
      return matchesSeverity && matchesSource && matchesQuery;
    });
  }

  get visibleAlerts(): ReplenishmentAlert[] {
    return this.filteredAlerts.slice(0, this.visibleLimit);
  }

  get criticalCount(): number {
    return this.alerts.filter(alert => alert.acopioSeverity === 'critical').length;
  }

  get replenishmentCount(): number {
    return this.alerts.filter(alert => alert.acopioSeverity === 'replenishment').length;
  }

  get darkStoreBreakCount(): number {
    return this.alerts.filter(alert => alert.darkStoreBreak).length;
  }

  get availableCount(): number {
    return this.alerts.filter(alert => alert.sourceStatus === 'available').length;
  }

  get transitCount(): number {
    return this.alerts.filter(alert => Number(alert.darkStoreTransit || 0) > 0).length;
  }

  setSeverityFilter(filter: SeverityFilter): void {
    this.severityFilter = filter;
    this.visibleLimit = 50;
  }

  setSourceFilter(filter: SourceFilter): void {
    this.sourceFilter = filter;
    this.visibleLimit = 50;
  }

  clearFilters(): void {
    this.searchQuery = '';
    this.severityFilter = 'all';
    this.sourceFilter = 'all';
    this.visibleLimit = 50;
  }

  loadMore(event: any): void {
    this.visibleLimit = Math.min(this.visibleLimit + 50, this.filteredAlerts.length);
    event?.target?.complete();
  }

  onSearch(): void {
    this.visibleLimit = 50;
  }

  onContentScroll(event: any): void {
    const scrollTop = Math.max(0, Number(event.detail?.scrollTop) || 0);
    if (scrollTop > this.lastScrollTop && scrollTop > 120) this.navScrollSvc.setNavVisible(false);
    else if (scrollTop < this.lastScrollTop - 10 || scrollTop < 70) this.navScrollSvc.setNavVisible(true);
    this.lastScrollTop = scrollTop;
  }

  formatSnapshotDate(value: string): string {
    const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return match ? `${match[3]}/${match[2]}/${match[1]}` : 'Sin corte';
  }

  trackByAlert(_index: number, alert: ReplenishmentAlert): string {
    return alert.id;
  }

  private rebuildAlerts(): void {
    this.alerts = this.alertsSvc.buildAlerts(this.products, this.batch);
    this.visibleLimit = Math.max(50, Math.min(this.visibleLimit, this.alerts.length || 50));
  }
}
