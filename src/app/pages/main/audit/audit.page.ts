import { Component, OnInit, inject, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { IonicModule } from '@ionic/angular';
import { SharedModule } from 'src/app/shared/shared-module';
import { FirebaseService } from 'src/app/services/firebase';
import { Utils } from 'src/app/services/utils';
import { Product } from 'src/app/models/product.model';
import { Subscription } from 'rxjs';
import { addIcons } from 'ionicons';
import { clipboardOutline, checkmarkDoneCircleOutline, layersOutline, saveOutline, scanOutline, cubeOutline } from 'ionicons/icons';

@Component({
  selector: 'app-audit',
  templateUrl: './audit.page.html',
  standalone: true,
  imports: [IonicModule, CommonModule, FormsModule, SharedModule]
})
export class AuditPage implements OnInit, OnDestroy {
  firebaseSvc = inject(FirebaseService);
  utilsSvc = inject(Utils);

  GOOGLE_URL = 'https://script.google.com/macros/s/AKfycbyWD_z8xRMH2VLctObdsL7SMYHDmSnyNC1jzCnPwmXoyTCXMqbU-DuPZvxxAzPPSDeh/exec';

  rackList: string[] = [];
  selectedRack: string = '';

  allProducts: Product[] = [];
  productsInRack: Product[] = [];

  physicalCounts: { [productId: string]: number | null } = {};
  auditModes: { [productId: string]: 'units' | 'boxes' } = {};

  loading: boolean = false;
  private productsSub!: Subscription;

  constructor() {
    addIcons({ clipboardOutline, checkmarkDoneCircleOutline, layersOutline, saveOutline, scanOutline, cubeOutline });
  }

  ngOnInit() {
    this.loadSlots();
  }

  ionViewWillEnter() {
    this.firebaseSvc.initProductsListener();
    this.productsSub = this.firebaseSvc.products$.subscribe(res => {
      this.allProducts = res;
      if (this.selectedRack) this.filterByRack();
    });
  }

  ionViewWillLeave() {
    if (this.productsSub) this.productsSub.unsubscribe();
  }

  ngOnDestroy() { this.ionViewWillLeave(); }

  async loadSlots() {
    this.loading = true;
    try {
      const { CapacitorHttp } = await import('@capacitor/core');
      const response = await CapacitorHttp.get({ url: `${this.GOOGLE_URL}?action=getSlots` });
      let data = response.data;
      if (typeof data === 'string') data = JSON.parse(data);

      if (data && Array.isArray(data) && data.length > 0) {
        this.rackList = data.map((item: any) => item.location || item.Location || item.LOCATION).filter(Boolean);
      } else {
        throw new Error('No data');
      }
    } catch (error) {
      console.warn('Error cargando slots de Sheets. Usando fallback de seguridad.', error);
      // Fallback de las 55 posiciones por si falla la conexión:
      this.rackList = [
        '1A', '1B', '1C', '2A', '2B', '2C', '3A', '3B', '3C', '4A', '4B', '4C', '5A', '5B', '5C',
        '6A', '6B', '6C', '7A', '7B', '7C', '8A', '8B', '8C', '9A', '9B', '9C', '10A', '10B', '10C',
        '11A', '11B', '11C', '12A', '12B', '12C', '13A', '13B', '13C', '14A', '14B', '14C', '15A',
        '15B', '15C', '16A', '16B', '16C', '17A', '17B', '17C', '18A', '18C', '19A', '19C'
      ];
    } finally {
      this.loading = false;
    }
  }

  filterByRack() {
    if (!this.selectedRack) return;
    const searchRack = this.selectedRack.toLowerCase().trim();
    this.productsInRack = this.allProducts.filter(p =>
      p.location && p.location.toLowerCase().trim() === searchRack
    );

    this.productsInRack.forEach(p => {
      if (this.physicalCounts[p.id!] === undefined) {
        this.physicalCounts[p.id!] = null;
        this.auditModes[p.id!] = 'units';
      }
    });
  }

  getEquivalentUnits(product: Product): number | null {
    const count = this.physicalCounts[product.id!];

    // 🟢 CAMBIO AQUÍ: Forzamos la comprobación de string vacío con (count as any) para evitar el error estricto de TS
    if (count === null || count === undefined || (count as any) === '') return null;

    if (this.auditModes[product.id!] === 'boxes') {
      return count * (product.unitsPerBox || 1);
    }
    return count;
  }

  async confirmAudit(product: Product) {
    const finalPhysCount = this.getEquivalentUnits(product);
    if (finalPhysCount === null || finalPhysCount < 0) {
      this.utilsSvc.presentToast({ message: 'Ingresa una cantidad física válida', color: 'warning', duration: 2000, position: 'middle' });
      return;
    }

    const currentStock = Number(product.stock || 0);
    const diff = finalPhysCount - currentStock;

    if (diff === 0) {
      this.utilsSvc.presentToast({ message: '✅ Stock cuadrado. Sin diferencias.', color: 'success', duration: 2000, position: 'middle' });
      this.physicalCounts[product.id!] = null;
      return;
    }

    const isPositive = diff > 0;
    const type = isPositive ? 'ajuste_positivo' : 'ajuste_negativo';
    const amount = Math.abs(diff);

    const loading = await this.utilsSvc.loading();
    await loading.present();

    const user = this.utilsSvc.getFromLocalStorage('user');
    const movement = {
      date: Date.now(),
      type: type,
      productName: product.name,
      sap: product.sap,
      ean: product.ean || '-',
      dun14: product.dun14 || '-',
      amount: amount,
      operatorMode: this.auditModes[product.id!],
      newStock: finalPhysCount,
      userName: user?.name || user?.email || 'Auditor',
      location: product.location || '-'
    };

    try {
      await this.firebaseSvc.updateDocument(`products/${product.id}`, { stock: finalPhysCount });
      await this.firebaseSvc.addDocument('movements', movement);

      const { CapacitorHttp } = await import('@capacitor/core');
      CapacitorHttp.post({
        url: this.GOOGLE_URL,
        headers: { 'Content-Type': 'application/json' },
        data: movement
      }).catch(err => console.error(err));

      this.utilsSvc.presentToast({ message: `Ajuste guardado: ${isPositive ? '+' : '-'}${amount} unidades.`, color: isPositive ? 'success' : 'warning', duration: 2500, position: 'middle' });
      this.physicalCounts[product.id!] = null;

    } catch (error: any) {
      this.utilsSvc.presentToast({ message: error.message, color: 'danger', duration: 3000, position: 'middle' });
    } finally {
      loading.dismiss();
    }
  }
}