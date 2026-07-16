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
import { arrowDownOutline, arrowUpOutline, documentTextOutline, personCircleOutline, calendarOutline, scanOutline, searchOutline } from 'ionicons/icons';

@Component({
  selector: 'app-history',
  templateUrl: './history.page.html',
  styleUrls: ['./history.page.scss'],
  standalone: true,
  imports: [IonicModule, CommonModule, FormsModule, SharedModule]
})
export class HistoryPage implements OnInit {

  firebaseSvc = inject(FirebaseService);
  utilsSvc = inject(Utils);

  loading: boolean = true;
  movements: any[] = [];
  searchQuery: string = '';
  chartInstance: any;

  GOOGLE_URL = 'https://script.google.com/macros/s/AKfycbyWD_z8xRMH2VLctObdsL7SMYHDmSnyNC1jzCnPwmXoyTCXMqbU-DuPZvxxAzPPSDeh/exec';

  constructor() {
    addIcons({ arrowDownOutline, arrowUpOutline, documentTextOutline, personCircleOutline, calendarOutline, scanOutline, searchOutline });
  }

  ngOnInit() { }
  ionViewWillEnter() { this.getMovements(); }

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
    if (!this.searchQuery.trim()) return this.movements;
    const query = this.searchQuery.toLowerCase().trim();
    return this.movements.filter((m: any) =>
      m.productName?.toLowerCase().includes(query) ||
      m.sap?.toLowerCase().includes(query) ||
      m.ean?.toLowerCase().includes(query) ||
      String(m.dun14 || '').toLowerCase().includes(query) ||
      m.userName?.toLowerCase().includes(query) ||
      m.location?.toLowerCase().includes(query)
    );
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
        if (m.type === 'inbound' || m.type === 'ajuste_positivo') sumIn += m.amount;
        if (m.type === 'outbound' || m.type === 'ajuste_negativo') sumOut += m.amount;
      });
      inData.push(sumIn); outData.push(sumOut);
    }

    this.chartInstance = new Chart(canvas, {
      type: 'bar',
      data: {
        labels: labels,
        datasets: [
          // 3. MODIFICADO: Ajustamos las etiquetas del gráfico para ser más descriptivos con la operación
          { label: 'Ingresos / Ajustes (+)', data: inData, backgroundColor: '#10DC60', borderRadius: 4 },
          { label: 'Egresos / Ajustes (-)', data: outData, backgroundColor: '#F04141', borderRadius: 4 }
        ]
      },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } }
    });
  }
}