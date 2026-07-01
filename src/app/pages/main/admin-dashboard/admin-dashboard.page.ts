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
  trendingUp, arrowUp, arrowDown, downloadOutline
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

  // Variables dinámicas
  totalStock: number = 0;
  lowStockItems: number = 0;
  recentMovements: any[] = [];
  topOperator: string = 'Calculando...';
  topProduct: string = 'Calculando...';

  // Lista unificada de productos para la tabla y descarga
  products: Product[] = [];

  chartInstance: any;
  private productsSub!: Subscription;
  private movementsUnsub: any;

  constructor() {
    addIcons({ searchOutline, cube, warning, person, trendingUp, arrowUp, arrowDown, downloadOutline });
  }

  ionViewWillEnter() {
    // 1. Escuchamos el inventario en tiempo real
    this.firebaseSvc.initProductsListener();
    this.productsSub = this.firebaseSvc.products$.subscribe(products => {
      this.products = products;
      this.totalStock = products.reduce((sum, p) => sum + Number(p.stock || 0), 0);
      this.lowStockItems = products.filter(p => Number(p.stock || 0) <= 10).length;
    });

    // 2. Escuchamos los Movimientos en Vivo
    this.loadMovements();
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
    this.movementsUnsub = this.firebaseSvc.getCollectionRealTime('movements', (snapshot) => {
      let allMovements = snapshot.docs.map((doc: any) => doc.data());
      allMovements.sort((a: any, b: any) => b.date - a.date);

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

  // Descarga limpia en formato compatible con Excel Latino (UTF-8 con BOM)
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
      headers.join(';'), // Cambiado a punto y coma para auto-separar en sistemas en español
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