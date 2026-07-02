import { Component, Input, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { IonicModule } from '@ionic/angular';
import { FirebaseService } from 'src/app/services/firebase';
import { Utils } from 'src/app/services/utils';
import { Product } from 'src/app/models/product.model';
import { HeaderComponent } from '../header/header.component';

import { BarcodeScanner, BarcodeFormat } from '@capacitor-mlkit/barcode-scanning';
import { addIcons } from 'ionicons';
import { scanOutline, copyOutline, cubeOutline, informationCircleOutline } from 'ionicons/icons';

@Component({
  selector: 'app-manage-stock',
  templateUrl: './manage-stock.component.html',
  styleUrls: ['./manage-stock.component.scss'],
  standalone: true,
  imports: [CommonModule, IonicModule, FormsModule, HeaderComponent]
})
export class ManageStockComponent implements OnInit {

  @Input() products: Product[] = [];
  selectedProduct: Product | null = null;
  transactionAmount: number = 1;
  movementUnit: 'boxes' | 'units' = 'boxes';

  firebaseSvc = inject(FirebaseService);
  utilsSvc = inject(Utils);

  constructor() { addIcons({ scanOutline, copyOutline, cubeOutline, informationCircleOutline }); }
  ngOnInit() { }

  async scanProduct() {
    const status = await BarcodeScanner.checkPermissions();
    if (status.camera !== 'granted') await BarcodeScanner.requestPermissions();
    try {
      const { barcodes } = await BarcodeScanner.scan({ formats: [BarcodeFormat.Ean13, BarcodeFormat.Ean8, BarcodeFormat.Itf, BarcodeFormat.Code128, BarcodeFormat.Code39] });
      if (barcodes.length > 0) {
        const code = barcodes[0].displayValue;
        const found = this.products.find(p => String(p.ean).trim() === String(code).trim() || (p.dun14 && String(p.dun14).trim() === String(code).trim()));
        if (found) {
          this.selectedProduct = found;
          this.transactionAmount = 1;
        } else {
          this.utilsSvc.presentToast({ message: `❌ El código ${code} no está registrado.`, duration: 3000, color: 'warning', position: 'middle' });
        }
      }
    } catch (error) { console.error(error); }
  }

  async updateStock(type: 'inbound' | 'outbound') {
    if (!this.selectedProduct || this.transactionAmount <= 0) return;

    const currentStock = Number(this.selectedProduct.stock || 0);
    const factorCaja = Number(this.selectedProduct.unitsPerBox || 1);
    const inputAmount = Number(this.transactionAmount);

    //Multiplica si esta en la pestaña cajas, de lo contrario usa el valor neto
    const computedUnits = this.movementUnit === 'boxes' ? (inputAmount * factorCaja) : inputAmount;
    let newStock = currentStock;

    if (type === 'inbound') {
      newStock = currentStock + computedUnits;
    } else {
      if (currentStock < computedUnits) {
        this.utilsSvc.presentToast({ message: `Stock insuficiente. requieres ${computedUnits} unds y hay ${currentStock} en rack.`, duration: 4000, color: 'danger', position: 'middle' });
        return;
      }
      newStock = currentStock - computedUnits;
    }



    const loading = await this.utilsSvc.loading();
    await loading.present();

    const path = `products/${this.selectedProduct.id}`;

    this.firebaseSvc.updateDocument(path, { stock: newStock }).then(async () => {
      const user = this.utilsSvc.getFromLocalStorage('user');
      const movement = {
        date: Date.now(),
        type: type,
        productName: this.selectedProduct!.name,
        sap: this.selectedProduct!.sap,
        ean: this.selectedProduct!.ean || '-',
        dun14: this.selectedProduct!.dun14 || '-',
        amount: computedUnits,
        operatorMode: this.movementUnit,
        newStock: newStock,
        userName: user?.name || user?.email || 'Operario',
        location: this.selectedProduct!.location || '-'
      };

      await this.firebaseSvc.addDocument('movements', movement);

      // 🔍 MÓDULO DE DIAGNÓSTICO EN VIVO PARA EXCEL (POST)
      try {
        const { CapacitorHttp } = await import('@capacitor/core');
        const GOOGLE_URL = 'https://script.google.com/macros/s/AKfycbyWD_z8xRMH2VLctObdsL7SMYHDmSnyNC1jzCnPwmXoyTCXMqbU-DuPZvxxAzPPSDeh/exec';

        CapacitorHttp.post({
          url: GOOGLE_URL,
          headers: { 'Content-Type': 'application/json' },
          data: movement
        }).then((response) => {
          // Si no devuelve un código de éxito (200 o 201), te avisa qué pasó
          if (response.status !== 200 && response.status !== 201) {
            this.utilsSvc.presentToast({
              message: `⚠️ Google Sheets rechazó el guardado (HTTP Status: ${response.status})`,
              duration: 5000,
              color: 'warning',
              position: 'bottom'
            });
          }
        }).catch(err => {
          // Alerta directa si la petición rebota antes de llegar a los servidores de Google
          this.utilsSvc.presentToast({
            message: `❌ Error de red local enviando a Excel: ${err.message || JSON.stringify(err)}`,
            duration: 5000,
            color: 'danger',
            position: 'bottom'
          });
        });
      } catch (httpErr: any) {
        console.error(httpErr);
      }

      if (this.selectedProduct) this.selectedProduct.stock = newStock;
      this.utilsSvc.presentToast({ message: type === 'inbound' ? `🟢 Recepción exitosa (+${computedUnits} unds)` : `🔴 Despacho exitoso (-${computedUnits} unds)`, duration: 2000, color: 'success', position: 'middle' });
      this.transactionAmount = 1;
    }).catch(error => {
      this.utilsSvc.presentToast({ message: error.message, duration: 2500, color: 'danger', position: 'middle' });
    }).finally(() => loading.dismiss());
  }
}