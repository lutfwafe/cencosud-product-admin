import { Component, OnInit, inject } from '@angular/core';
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
import {
  arrowDownOutline, arrowUpOutline, documentTextOutline, personCircleOutline,
  scanOutline, searchOutline, trendingUpOutline, trendingDownOutline,
  peopleOutline, pulseOutline, cubeOutline, locationOutline, timeOutline
} from 'ionicons/icons';

@Component({
  selector: 'app-history',
  templateUrl: './history.page.html',
  standalone: true,
  imports: [IonicModule, CommonModule, FormsModule, SharedModule]
})
export class HistoryPage implements OnInit {

  firebaseSvc = inject(FirebaseService);
  utilsSvc = inject(Utils);
  private navScrollSvc = inject(NavScrollService);
  private lastScrollTop = 0;
  private scrollDownStartTop = 0;

  loading: boolean = true;
  movements: any[] = [];
  searchQuery: string = '';
  movementFilter: 'all' | 'inbound' | 'outbound' | 'audit' = 'all';
  chartInstance: any;

  GOOGLE_URL = 'https://script.google.com/macros/s/AKfycbyWD_z8xRMH2VLctObdsL7SMYHDmSnyNC1jzCnPwmXoyTCXMqbU-DuPZvxxAzPPSDeh/exec';

  constructor() {
    addIcons({
      arrowDownOutline, arrowUpOutline, documentTextOutline, personCircleOutline,
      scanOutline, searchOutline, trendingUpOutline, trendingDownOutline,
      peopleOutline, pulseOutline, cubeOutline, locationOutline, timeOutline
    });
  }

  ngOnInit() { }
  ionViewWillEnter() {
    this.resetBottomNav();
    this.getMovements();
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

  private resetBottomNav() {
    this.lastScrollTop = 0;
    this.scrollDownStartTop = 0;
    this.navScrollSvc.reset();
  }

  async getMovements() {
    this.loading = true;
    try {
      const { CapacitorHttp } = await import('@capacitor/core');
      const response = await CapacitorHttp.get({ url: this.GOOGLE_URL });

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

      this.loading = false;
      setTimeout(() => this.generateChart(), 150);
    } catch (error: any) {
      console.error(error);
      this.utilsSvc.presentToast({
        message: `❌ Fallo crítico de red local en Historial: ${error.message || JSON.stringify(error)}`,
        duration: 6000,
        color: 'danger',
        position: 'top'
      });
      this.loading = false;
    }
  }

  // 1. MODIFICADO: Ahora incluye "location" para poder filtrar directo por el ID del rack
  get filteredMovements() {
    const query = this.searchQuery.toLowerCase().trim();
    return this.movements.filter((m: any) => {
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
    setTimeout(() => this.generateChart());
  }

  clearSearch() {
    this.searchQuery = '';
    this.generateChart();
  }

  resetFilters() {
    this.searchQuery = '';
    this.movementFilter = 'all';
    setTimeout(() => this.generateChart());
  }

  async scanToSearch() {
    const status = await BarcodeScanner.checkPermissions();
    if (status.camera !== 'granted') await BarcodeScanner.requestPermissions();
    try {
      const { barcodes } = await BarcodeScanner.scan({ formats: [BarcodeFormat.Ean13, BarcodeFormat.Ean8, BarcodeFormat.Itf, BarcodeFormat.Code128, BarcodeFormat.Code39] });
      if (barcodes.length > 0) {
        this.searchQuery = barcodes[0].displayValue;
        this.generateChart();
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
}
