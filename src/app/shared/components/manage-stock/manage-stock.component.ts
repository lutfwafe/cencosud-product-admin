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
import { scanOutline, copyOutline } from 'ionicons/icons';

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

  firebaseSvc = inject(FirebaseService);
  utilsSvc = inject(Utils);

  constructor() {
    addIcons({ scanOutline, copyOutline });
  }

  ngOnInit() { }

  async scanProduct() {
    const status = await BarcodeScanner.checkPermissions();
    if (status.camera !== 'granted') {
      await BarcodeScanner.requestPermissions();
    }

    try {
      const { barcodes } = await BarcodeScanner.scan({
        formats: [BarcodeFormat.Ean13, BarcodeFormat.Ean8, BarcodeFormat.Itf]
      });

      if (barcodes.length > 0) {
        const code = barcodes[0].displayValue;

        const found = this.products.find(p =>
          String(p.ean).trim() === String(code).trim() ||
          (p.dun14 && String(p.dun14).trim() === String(code).trim())
        );

        if (found) {
          this.selectedProduct = found;
          this.transactionAmount = 1;
          this.utilsSvc.presentToast({
            message: `Producto localizado: ${found.name}`,
            duration: 1500,
            color: 'success',
            position: 'top'
          });
        } else {
          this.utilsSvc.presentToast({
            message: `❌ El código ${code} no está registrado en ninguna ubicación.`,
            duration: 3000,
            color: 'warning',
            position: 'middle'
          });
        }
      }
    } catch (error) {
      console.error('Error al escanear en flujos de stock:', error);
    }
  }

  async updateStock(type: 'inbound' | 'outbound') {
    if (!this.selectedProduct || this.transactionAmount <= 0) return;

    const currentStock = Number(this.selectedProduct.stock || 0);
    const amount = Number(this.transactionAmount);
    let newStock = currentStock;

    if (type === 'inbound') {
      newStock = currentStock + amount;
    } else if (type === 'outbound') {
      if (currentStock < amount) {
        this.utilsSvc.presentToast({
          message: `❌ Stock insuficiente. Solo quedan ${currentStock} unidades.`,
          duration: 3000,
          color: 'danger',
          position: 'middle'
        });
        return;
      }
      newStock = currentStock - amount;
    }

    const loading = await this.utilsSvc.loading();
    await loading.present();

    // 🟢 CAMBIADO: Ruta directa a la celda global del producto
    const path = `products/${this.selectedProduct.id}`;

    this.firebaseSvc.updateDocument(path, { stock: newStock }).then(() => {
      if (this.selectedProduct) {
        this.selectedProduct.stock = newStock;
      }

      this.utilsSvc.presentToast({
        message: type === 'inbound' ? `🟢 Recepción exitosa (+${amount} unds)` : `🔴 Despacho exitoso (-${amount} unds)`,
        duration: 2000,
        color: 'success',
        position: 'middle'
      });

      this.transactionAmount = 1;

    }).catch(error => {
      console.error(error);
      this.utilsSvc.presentToast({ message: error.message, duration: 2500, color: 'danger', position: 'middle' });
    }).finally(() => loading.dismiss());
  }
}