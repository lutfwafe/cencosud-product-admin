import { CommonModule } from '@angular/common';
import { Component, inject, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonicModule } from '@ionic/angular';
import { FirebaseService } from 'src/app/services/firebase';
import { Utils } from 'src/app/services/utils';
import { AddUpdateProductComponent } from 'src/app/shared/components/add-update-product/add-update-product.component';
import { SharedModule } from 'src/app/shared/shared-module';
import { Product } from 'src/app/models/product.model';
import { User } from 'src/app/models/user.model';
import { addIcons } from 'ionicons';
import {
  add, createOutline, trashOutline, cubeOutline, alertCircleOutline,
  documentTextOutline, barcodeOutline, locationOutline, listOutline, searchOutline, scanOutline,
  storefrontOutline
} from 'ionicons/icons';
import { Chart } from 'chart.js/auto';

import { BarcodeScanner, BarcodeFormat } from '@capacitor-mlkit/barcode-scanning';
import { ManageStockComponent } from 'src/app/shared/components/manage-stock/manage-stock.component';
import { NavScrollService } from 'src/app/services/nav-scroll.service';
import { GoogleSheetsInventoryService } from 'src/app/services/google-sheets-inventory.service';
import { GoogleSheetsDarkStoreStockService } from 'src/app/services/google-sheets-darkstore-stock.service';
import { ReplenishmentAlertService } from 'src/app/services/replenishment-alert.service';

@Component({
  selector: 'app-home',
  templateUrl: './home.page.html',
  styleUrls: ['./home.page.scss'],
  standalone: true,
  imports: [IonicModule, CommonModule, FormsModule, SharedModule]
})
export class HomePage implements OnInit {

  firebaseSvc = inject(FirebaseService);
  utilsSvc = inject(Utils);
  private inventorySvc = inject(GoogleSheetsInventoryService);
  private darkStoreStockSvc = inject(GoogleSheetsDarkStoreStockService);
  private replenishmentAlertSvc = inject(ReplenishmentAlertService);
  private navScrollSvc = inject(NavScrollService);
  private lastScrollTop = 0;
  private scrollDownStartTop = 0;
  private chartRenderTimer: ReturnType<typeof setTimeout> | null = null;

  products: Product[] = [];
  filteredProducts: Product[] = [];
  visibleProductLimit: number = 48;
  loadingProducts: boolean = true;
  searchQuery: string = '';
  darkStoreStockDate: string = '';
  darkStoreStockImportedAt: string = '';
  darkStoreStockUnavailable: boolean = false;
  deletingProductSap: string = '';

  selectedCategory: string = 'todos';
  chartInstance: any;
  rackChartInstance: any;

  constructor() {
    addIcons({
      add, createOutline, trashOutline, cubeOutline, alertCircleOutline,
      documentTextOutline, barcodeOutline, locationOutline, listOutline, searchOutline, scanOutline,
      storefrontOutline
    });
  }

  ngOnInit() {

  }

  ionViewWillEnter() {
    this.resetBottomNav();
    void this.loadProductsFromSheets(false);
  }

  ionViewWillLeave() {
    this.resetBottomNav();
    if (this.chartRenderTimer) clearTimeout(this.chartRenderTimer);
    if (this.chartInstance) {
      this.chartInstance.destroy();
    }
    if (this.rackChartInstance) {
      this.rackChartInstance.destroy();
    }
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

  private async loadProductsFromSheets(forceRefresh: boolean): Promise<void> {
    this.loadingProducts = this.inventorySvc.getCurrentValue().length === 0;
    try {
      const products = await this.inventorySvc.loadInventory(forceRefresh);
      const cachedDarkStoreBatch = this.darkStoreStockSvc.getCurrentBatch();
      this.darkStoreStockDate = cachedDarkStoreBatch?.snapshotDate || '';
      this.darkStoreStockImportedAt = cachedDarkStoreBatch?.importedAt || '';
      this.products = this.darkStoreStockSvc.enrichProducts(products, cachedDarkStoreBatch);
      this.applyFilter();
      this.loadingProducts = false;

      // El corte DarkStore es una referencia secundaria y no debe detener el
      // inventario, la búsqueda ni la navegación de la pantalla principal.
      void this.darkStoreStockSvc.loadLatest(forceRefresh).then(darkStoreBatch => {
        this.darkStoreStockUnavailable = false;
        this.darkStoreStockDate = darkStoreBatch?.snapshotDate || '';
        this.darkStoreStockImportedAt = darkStoreBatch?.importedAt || '';
        this.products = this.darkStoreStockSvc.enrichProducts(products, darkStoreBatch);
        this.applyFilter();
      }).catch(error => {
        console.warn('No se pudo cargar el stock general DarkStore', error);
        this.darkStoreStockUnavailable = true;
      });
    } catch (error) {
      console.error('Error al cargar el inventario desde Google Sheets', error);
      const cachedProducts = this.inventorySvc.getCurrentValue();
      if (cachedProducts.length > 0) {
        this.products = this.darkStoreStockSvc.enrichProducts(cachedProducts, this.darkStoreStockSvc.getCurrentBatch());
        this.applyFilter();
      }
      this.utilsSvc.presentToast({
        message: 'No se pudo cargar el stock actualizado de Google Sheets. Intenta nuevamente.',
        duration: 3500,
        color: 'danger',
        position: 'middle'
      });
    } finally {
      this.loadingProducts = false;
    }
  }

  user(): User {
    return this.utilsSvc.getFromLocalStorage('user');
  }

  applyFilter() {
    let baseProducts = [...this.products];

    if (this.selectedCategory !== 'todos') {
      baseProducts = baseProducts.filter(products => {
        if (!products.category) return false;
        const cat = String(products.category).toLowerCase().trim();
        // Cruce tolerante para soportar indistintamente 'refri' o 'refrigerado'
        return cat === this.selectedCategory || (this.selectedCategory === 'refrigerado' && cat === 'refri');
      });
    }

    if (!this.searchQuery || !this.searchQuery.trim()) {
      this.filteredProducts = baseProducts;
      this.visibleProductLimit = 48;
      // 🟢 AGREGA ESTA LÍNEA: Actualiza el gráfico cuando cambias de pestaña
      this.scheduleDashboardCharts();
      return;
    }

    const query = this.searchQuery.toLowerCase().trim();
    this.filteredProducts = baseProducts.filter(product => {
      return (
        product.name.toLowerCase().includes(query) ||
        product.sap.toLowerCase().includes(query) ||
        product.ean.toLowerCase().includes(query) ||
        (product.dun14 && product.dun14.toLowerCase().includes(query))
      );
    });
    this.visibleProductLimit = 48;

    this.scheduleDashboardCharts();
  }

  onSearch() {
    this.applyFilter();
  }

  get visibleProducts(): Product[] {
    return this.filteredProducts.slice(0, this.visibleProductLimit);
  }

  loadMoreProducts(event: any): void {
    this.visibleProductLimit = Math.min(this.visibleProductLimit + 48, this.filteredProducts.length);
    event?.target?.complete();
  }

  trackByProduct(_index: number, product: Product): string {
    return String(product.id || product.sap);
  }

  renderDashboardCharts() {
    const canvasSKU = document.getElementById('unassignedHomeChart') as HTMLCanvasElement;
    const canvasRack = document.getElementById('rackOccupancyChart') as HTMLCanvasElement;

    if (this.chartInstance) this.chartInstance.destroy();
    if (this.rackChartInstance) this.rackChartInstance.destroy();

    // Universo filtrado por pestaña para el Gráfico 1 (Catalogación de la Zona)
    let contextualProducts = [...this.products];
    if (this.selectedCategory !== 'todos') {
      contextualProducts = contextualProducts.filter(p => {
        if (!p.category) return false;
        const cat = p.category.toLowerCase().trim();
        return cat === this.selectedCategory || (this.selectedCategory === 'refrigerado' && cat === 'refri');
      });
    }

    // ----------------------------------------------------
    // GRÁFICO 1: AUDITORÍA DE SKUs (CONTESTUAL POR PESTAÑA)
    // ----------------------------------------------------
    if (canvasSKU && contextualProducts.length > 0) {
      const unassignedKeywords = ['sin_asignar', 'sin_assignar', 'sin asignar', '-', ''];
      const sinUbicacion = contextualProducts.filter(p =>
        unassignedKeywords.includes(p.location?.toLowerCase().trim() || '')
      ).length;
      const conUbicacion = contextualProducts.length - sinUbicacion;
      const totalSKUs = contextualProducts.length;

      const porcSin = Math.round((sinUbicacion / totalSKUs) * 100) || 0;
      const porcCon = Math.round((conUbicacion / totalSKUs) * 100) || 0;

      this.chartInstance = new Chart(canvasSKU, {
        type: 'doughnut',
        data: {
          labels: [`Sin Ubicación: ${sinUbicacion} SKU (${porcSin}%)`, `Ubicados: ${conUbicacion} SKU (${porcCon}%)`],
          datasets: [{
            data: [sinUbicacion, conUbicacion],
            backgroundColor: ['#ef4444', '#3b82f6'],
            borderWidth: 2,
            borderColor: '#ffffff',
            hoverOffset: 4
          }]
        },
        options: {
          responsive: true, maintainAspectRatio: false, cutout: '76%',
          plugins: { legend: { position: 'bottom', labels: { boxWidth: 7, usePointStyle: true, font: { size: 10, weight: 'bold' } } } }
        },
        plugins: [{
          id: 'centerKPI-SKU',
          afterDraw: (chart) => {
            const { ctx, chartArea: { top, bottom, left, right, width, height } } = chart;
            ctx.save();
            const centerX = left + width / 2; const centerY = top + height / 2;
            ctx.font = 'bold 24px Inter, system-ui, sans-serif';
            ctx.fillStyle = sinUbicacion > 0 ? '#ef4444' : '#10b981';
            ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText(sinUbicacion.toString(), centerX, centerY - 6);
            ctx.font = '800 8px Inter, system-ui, sans-serif'; ctx.fillStyle = '#94a3b8';
            ctx.fillText('POR UBICAR', centerX, centerY + 14);
            ctx.restore();
          }
        }]
      });
    }

    // ----------------------------------------------------
    // GRÁFICO 2: OCUPACIÓN FÍSICA DE RACKS (100% GLOBAL)
    // ----------------------------------------------------
    if (canvasRack) {
      // Matriz maestra fija de tus 55 posiciones autorizadas en el layout
      const masterSlots = [
        '1a', '1b', '1c', '2a', '2b', '2c', '3a', '3b', '3c', '4a', '4b', '4c', '5a', '5b', '5c',
        '6a', '6b', '6c', '7a', '7b', '7c', '8a', '8b', '8c', '9a', '9b', '9c', '10a', '10b', '10c',
        '11a', '11b', '11c', '12a', '12b', '12c', '13a', '13b', '13c', '14a', '14b', '14c', '15a', '15b', '15c',
        '16a', '16b', '16c', '17a', '17b', '17c', '18a', '18c', '19a', '19c'
      ];

      const posicionesOcupadasGlobales = new Set<string>();

      // 🟢 CORRECCIÓN LOGÍSTICA CRÍTICA: Iteramos sobre 'this.products' (toda la tienda)
      // sin importar qué pestaña tenga seleccionada el operario en el front.
      this.products.forEach(p => {
        if (p.location) {
          const locClean = p.location.toLowerCase().trim();
          if (masterSlots.includes(locClean)) {
            posicionesOcupadasGlobales.add(locClean);
          }
        }
      });

      const totalSlotsMaster = masterSlots.length; // Siempre será 55
      const cantidadOcupados = posicionesOcupadasGlobales.size;
      const cantidadDisponibles = totalSlotsMaster - cantidadOcupados;

      const porcOcupado = Math.round((cantidadOcupados / totalSlotsMaster) * 100) || 0;
      const porcDisponible = Math.round((cantidadDisponibles / totalSlotsMaster) * 100) || 0;

      this.rackChartInstance = new Chart(canvasRack, {
        type: 'doughnut',
        data: {
          labels: [`Ocupados: ${cantidadOcupados} Pos (${porcOcupado}%)`, `Disponibles: ${cantidadDisponibles} Pos (${porcDisponible}%)`],
          datasets: [{
            data: [cantidadOcupados, cantidadDisponibles],
            backgroundColor: ['#f59e0b', '#10b981'], // Amarillo industrial y Verde éxito
            borderWidth: 2,
            borderColor: '#ffffff',
            hoverOffset: 4
          }]
        },
        options: {
          responsive: true, maintainAspectRatio: false, cutout: '76%',
          plugins: {
            legend: { position: 'bottom', labels: { boxWidth: 7, usePointStyle: true, font: { size: 10, weight: 'bold' } } },
            tooltip: {
              callbacks: {
                label: (context) => ` Layout Maipú: ${context.raw} posiciones físicas`
              }
            }
          }
        },
        plugins: [{
          id: 'centerKPI-Rack',
          afterDraw: (chart) => {
            const { ctx, chartArea: { top, bottom, left, right, width, height } } = chart;
            ctx.save();
            const centerX = left + width / 2; const centerY = top + height / 2;
            ctx.font = 'bold 24px Inter, system-ui, sans-serif'; ctx.fillStyle = '#1e293b';
            ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText(`${porcOcupado}%`, centerX, centerY - 6);
            ctx.font = '800 8px Inter, system-ui, sans-serif'; ctx.fillStyle = '#94a3b8';
            ctx.fillText('OCUPACIÓN TOTAL', centerX, centerY + 14); // Cambiado a descriptivo global
            ctx.restore();
          }
        }]
      });
    }
  }

  private scheduleDashboardCharts(): void {
    if (this.chartRenderTimer) clearTimeout(this.chartRenderTimer);
    this.chartRenderTimer = setTimeout(() => {
      this.chartRenderTimer = null;
      this.renderDashboardCharts();
    }, 140);
  }


  async scanToSearch() {
    const status = await BarcodeScanner.checkPermissions();
    if (status.camera !== 'granted') await BarcodeScanner.requestPermissions();
    try {
      const { barcodes } = await BarcodeScanner.scan({
        formats: [BarcodeFormat.Ean13, BarcodeFormat.Ean8, BarcodeFormat.Itf, BarcodeFormat.Code128, BarcodeFormat.Code39]
      });
      if (barcodes.length > 0) {
        this.searchQuery = barcodes[0].displayValue;
        this.applyFilter();
      }
    } catch (error) {
      console.error(error);
    }
  }

  async doRefresh(event: any) {
    try {
      await this.loadProductsFromSheets(true);
    } finally {
      event.target.complete();
    }
  }

  signOut() {
    this.firebaseSvc.signOut();
  }

  getTotalStock() {
    return this.products.reduce((sum, product) => sum + Number(product.stock || 0), 0);
  }

  getDarkStoreMatchedCount() {
    return this.products.filter(product => product.darkStoreStock !== null && product.darkStoreStock !== undefined).length;
  }

  getDarkStoreBreakCount() {
    return this.products.filter(product =>
      this.replenishmentAlertSvc.hasAssignedLocation(product.location) &&
      product.darkStoreStock !== null &&
      product.darkStoreStock !== undefined &&
      Number(product.darkStoreStock) <= this.replenishmentAlertSvc.darkStoreBreakMax
    ).length;
  }

  formatSnapshotDate(value: string | undefined): string {
    const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return match ? `${match[3]}/${match[2]}/${match[1]}` : 'Sin carga';
  }

  get isMovilizador(): boolean {
    const user = this.utilsSvc.getFromLocalStorage('user') as User | null;
    return user?.role === 'movilizador';
  }

  async addUpdateProduct(product?: Product) {
    if (!this.canManageProducts()) return;

    const result = await this.utilsSvc.presentModal({
      component: AddUpdateProductComponent,
      cssClass: 'add-update-modal',
      componentProps: { product, products: this.products }
    });
    if (result?.success) await this.loadProductsFromSheets(true);
  }

  async openManageStock() {
    await this.utilsSvc.presentModal({
      component: ManageStockComponent,
      cssClass: 'add-update-modal',
      componentProps: { products: this.products }
    });
  }

  confirmDeleteProduct(product: Product) {
    if (!this.canManageProducts()) return;

    this.utilsSvc.presentToast({
      message: `¿Eliminar "${product.name}"?`,
      duration: 4000,
      color: 'warning',
      position: 'middle',
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        { text: 'Eliminar', handler: () => { this.deleteProduct(product); } }
      ]
    });
  }

  async deleteProduct(product: Product) {
    if (!this.canManageProducts()) return;
    const sap = this.normalizeSap(product.sap);
    if (!sap || this.deletingProductSap === sap) return;

    this.deletingProductSap = sap;
    try {
      await this.inventorySvc.deleteProduct(product);

      // Firebase conserva únicamente metadatos complementarios. Si existe una
      // ficha para este SAP, se marca como eliminada; nunca se construye una ruta
      // con un ID indefinido.
      const firebaseProduct = this.firebaseSvc.getProductsCurrentValue()
        .find(item => this.normalizeSap(item.sap) === sap);
      const firebaseId = product.id || firebaseProduct?.id;
      if (firebaseId) {
        try {
          await this.firebaseSvc.deleteDocument(`products/${firebaseId}`);
        } catch (metadataError) {
          console.warn(`El SAP ${sap} se eliminó de Google Sheets, pero no se pudo limpiar su metadata`, metadataError);
        }
      }

      this.products = this.darkStoreStockSvc.enrichProducts(
        this.inventorySvc.getCurrentValue(),
        this.darkStoreStockSvc.getCurrentBatch()
      );
      this.applyFilter();
      this.utilsSvc.presentToast({
        message: `Producto SAP ${sap} eliminado correctamente.`,
        duration: 1800,
        color: 'success',
        position: 'middle'
      });
    } catch (error: any) {
      this.utilsSvc.presentToast({
        message: error?.message || 'No se pudo eliminar el producto.',
        duration: 4000,
        color: 'danger',
        position: 'middle'
      });
    } finally {
      this.deletingProductSap = '';
    }
  }

  isDeletingProduct(product: Product): boolean {
    return this.deletingProductSap === this.normalizeSap(product.sap);
  }

  private normalizeSap(value: unknown): string {
    return String(value ?? '').trim().toUpperCase().replace(/\.0+$/, '').replace(/^0+(?=\d)/, '');
  }

  private canManageProducts(): boolean {
    if (!this.isMovilizador) return true;

    this.utilsSvc.presentToast({
      message: 'Tu perfil permite consultar el inventario, pero no administrar productos.',
      duration: 3000,
      color: 'warning',
      position: 'middle',
      icon: 'shield-half-outline'
    });
    return false;
  }
}
