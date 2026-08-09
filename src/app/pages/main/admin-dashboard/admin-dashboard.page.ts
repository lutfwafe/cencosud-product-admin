import { Component, OnDestroy, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { IonicModule } from '@ionic/angular';
import { FirebaseService } from 'src/app/services/firebase';
import { Subscription } from 'rxjs';
import Chart from 'chart.js/auto';
import { addIcons } from 'ionicons';
import {
  searchOutline, cube, warning, person,
  trendingUp, arrowUp, arrowDown, downloadOutline, cloudUploadOutline,
  storefrontOutline, arrowBackOutline, checkmarkCircleOutline,
  copyOutline, documentTextOutline, syncOutline
} from 'ionicons/icons';
import { Product } from 'src/app/models/product.model';

@Component({
  selector: 'app-admin-dashboard',
  templateUrl: './admin-dashboard.page.html',
  styleUrls: ['./admin-dashboard.page.scss'],
  standalone: true,
  imports: [IonicModule, CommonModule, FormsModule]
})
export class AdminDashboardPage implements OnDestroy {

  firebaseSvc = inject(FirebaseService);

  // Variables dinámicas del Dashboard
  totalStock: number = 0;
  lowStockItems: number = 0;
  recentMovements: any[] = [];
  topOperator: string = 'Calculando...';
  topProduct: string = 'Calculando...';

  // 1. Carga masiva de Pedidos SAP a Drive
  rawSapText: string = '';
  uploading: boolean = false;
  GOOGLE_URL = 'https://script.google.com/macros/s/AKfycbyWD_z8xRMH2VLctObdsL7SMYHDmSnyNC1jzCnPwmXoyTCXMqbU-DuPZvxxAzPPSDeh/exec';

  // 2. Consola de Pedidos y Rolls (Web)
  loadingOrders: boolean = false;
  rawOrders: any[] = [];
  localesGroup: any[] = [];
  selectedLocalGroup: any = null;
  activeTabOrders: string = 'pendientes'; // 'pendientes' | 'rolls'
  activeRollsList: string[] = [];
  selectedRollToInspect: string = '';

  // Inputs locales por producto
  pickedAmounts: { [rowIndex: number]: number } = {};
  selectedRolls: { [rowIndex: number]: string } = {};
  localDictionary: { [code: string]: string } = {};

  // Lista de inventario
  products: Product[] = [];

  chartInstance: any;
  private productsSub!: Subscription;
  private movementsUnsub: any;

  constructor() {
    addIcons({
      searchOutline, cube, warning, person,
      trendingUp, arrowUp, arrowDown, downloadOutline, cloudUploadOutline,
      storefrontOutline, arrowBackOutline, checkmarkCircleOutline,
      copyOutline, documentTextOutline, syncOutline
    });
  }

  ionViewWillEnter() {
    // Escuchar inventario en tiempo real
    this.firebaseSvc.initProductsListener();
    this.productsSub = this.firebaseSvc.products$.subscribe(products => {
      this.products = products;
      this.totalStock = products.reduce((sum, p) => sum + Number(p.stock || 0), 0);
      this.lowStockItems = products.filter(p => Number(p.stock || 0) <= 10).length;
    });

    // Escuchar movimientos
    this.loadMovements();

    // Cargar pedidos y locales desde Drive
    this.fetchOrdersAndLocalesFromDrive();
  }

  ionViewWillLeave() {
    if (this.productsSub) this.productsSub.unsubscribe();
    if (this.movementsUnsub) this.movementsUnsub();
    if (this.chartInstance) this.chartInstance.destroy();
  }

  ngOnDestroy() {
    this.ionViewWillLeave();
  }

  loadMovements() {
    const thirtyDaysAgo = Date.now() - (30 * 24 * 60 * 60 * 1000);

    this.movementsUnsub = this.firebaseSvc.getRecentMovementsRealTime(thirtyDaysAgo, (snapshot) => {
      let allMovements = snapshot.docs.map((doc: any) => doc.data());

      this.recentMovements = allMovements.slice(0, 5);
      this.calculateTopStats(allMovements);
      this.generateChart(allMovements);

    }, (err) => console.error("Error cargando movimientos en vivo", err));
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
        if (m.type === 'inbound') sumIn += m.amount;
        if (m.type === 'outbound') sumOut += m.amount;
      });

      inData.push(sumIn);
      outData.push(sumOut);
    }

    Chart.defaults.color = 'rgba(255, 255, 255, 0.7)';

    this.chartInstance = new Chart(canvas, {
      type: 'line',
      data: {
        labels: labels,
        datasets: [
          {
            label: 'Recepción (+)', data: inData,
            borderColor: '#4ade80', backgroundColor: 'rgba(74, 222, 128, 0.1)',
            fill: true, tension: 0.4, borderWidth: 2
          },
          {
            label: 'Picking (-)', data: outData,
            borderColor: '#f87171', backgroundColor: 'rgba(248, 113, 113, 0.1)',
            fill: true, tension: 0.4, borderWidth: 2
          }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          y: { grid: { color: 'rgba(255, 255, 255, 0.1)' } },
          x: { grid: { display: false } }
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
    this.loadingOrders = true;
    try {
      const { CapacitorHttp } = await import('@capacitor/core');

      // 1. Cargar nombres de locales
      try {
        const resLocales = await CapacitorHttp.get({
          url: `${this.GOOGLE_URL}?action=getLocales`
        });
        const localesData = typeof resLocales.data === 'string' ? JSON.parse(resLocales.data) : resLocales.data;

        if (Array.isArray(localesData)) {
          this.localDictionary = {};
          localesData.forEach((item: any) => {
            if (item.centro && item.nombre) {
              const cleanKey = String(item.centro).trim().toUpperCase();
              this.localDictionary[cleanKey] = String(item.nombre).trim();
            }
          });
        }
      } catch (e) {
        console.warn('Error al cargar locales de Drive', e);
      }

      // 2. Cargar pedidos
      const response = await CapacitorHttp.get({
        url: `${this.GOOGLE_URL}?action=getOrders`
      });
      const data = typeof response.data === 'string' ? JSON.parse(response.data) : response.data;
      this.rawOrders = data || [];

      this.rawOrders.forEach(item => {
        if (!this.pickedAmounts[item.rowIndex]) {
          this.pickedAmounts[item.rowIndex] = item.ctdReparto || 1;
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
      if (!this.selectedRolls[item.rowIndex]) {
        this.selectedRolls[item.rowIndex] = this.activeRollsList[0];
      }
    });

    if (!this.selectedRollToInspect && this.activeRollsList.length > 0) {
      this.selectedRollToInspect = this.activeRollsList[0];
    }
  }

  onRollSelectChange(rowIndex: number, event: any) {
    const value = event.target ? event.target.value : event.detail?.value;

    if (value === 'NEW_ROLL') {
      const nextNum = this.activeRollsList.length + 1;
      const newRollName = `Roll ${nextNum}`;

      if (!this.activeRollsList.includes(newRollName)) {
        this.activeRollsList.push(newRollName);
      }

      this.selectedRolls[rowIndex] = newRollName;
      this.firebaseSvc.utilsSvc.presentToast({
        message: `Se ha creado el ${newRollName}`,
        color: 'primary', duration: 2000, position: 'top'
      });
    }
  }

  getPendingItems(items: any[]): any[] {
    return items.filter(i => !i.roll || i.roll.trim() === '');
  }

  getPendingItemsCount(items: any[]): number {
    return this.getPendingItems(items).length;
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
  async confirmPickItem(item: any) {
    const amountToPick = Number(this.pickedAmounts[item.rowIndex]);
    const rollSelected = this.selectedRolls[item.rowIndex] || 'Roll 1';

    if (!amountToPick || amountToPick <= 0) {
      this.firebaseSvc.utilsSvc.presentToast({ message: 'Ingresa una cantidad válida mayor a 0', color: 'warning', duration: 2500, position: 'middle' });
      return;
    }

    if (amountToPick > item.ctdReparto) {
      this.firebaseSvc.utilsSvc.presentToast({ message: `No puedes ingresar más de las ${item.ctdReparto} unidades solicitadas`, color: 'danger', duration: 3000, position: 'middle' });
      return;
    }

    const loading = await this.firebaseSvc.utilsSvc.loading();
    await loading.present();

    try {
      const { CapacitorHttp } = await import('@capacitor/core');

      await CapacitorHttp.post({
        url: this.GOOGLE_URL,
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        data: {
          action: 'pick_order_item',
          rowIndex: item.rowIndex,
          pickedAmount: amountToPick,
          rollName: rollSelected
        }
      });

      this.firebaseSvc.utilsSvc.presentToast({
        message: `¡Guardado! ${amountToPick} unds asignadas a ${rollSelected}`,
        color: 'success', duration: 2500, position: 'middle'
      });

      await this.fetchOrdersAndLocalesFromDrive();
    } catch (error: any) {
      console.error(error);
      this.firebaseSvc.utilsSvc.presentToast({ message: 'Error de conexión al guardar en Drive', color: 'danger', duration: 3000, position: 'middle' });
    } finally {
      loading.dismiss();
    }
  }

  // DESCARGA CSV DE INVENTARIO
  exportCSV() {
    if (this.products.length === 0) return;

    const headers = ['Articulo SAP', 'Descripcion/Producto', 'Codigo EAN', 'Codigo DUN14', 'Ubicacion Rack', 'Stock (Unidades)', 'Unidades por Caja', 'Stock Equivalente (Cajas)'];

    const rows = this.products.map(p => {
      const unitsPerBox = p.unitsPerBox || 1;
      const boxesEquivalent = (p.stock / unitsPerBox).toFixed(1);
      return [
        p.sap,
        `"${p.name.replace(/"/g, '""')}"`,
        p.ean,
        p.dun14 || '-',
        p.location,
        p.stock,
        unitsPerBox,
        boxesEquivalent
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
    link.setAttribute('download', `inventario_darkstore_${dateStamp}.csv`);
    document.body.appendChild(link);

    link.click();
    document.body.removeChild(link);
  }
}
