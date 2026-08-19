import { Component, Input, OnDestroy, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { IonicModule } from '@ionic/angular';
import { Utils } from 'src/app/services/utils';
import { Product } from 'src/app/models/product.model';
import { HeaderComponent } from '../header/header.component';
import { GoogleSheetsInventoryService } from 'src/app/services/google-sheets-inventory.service';
import { GoogleSheetsDarkStoreStockService } from 'src/app/services/google-sheets-darkstore-stock.service';
import { Subscription } from 'rxjs';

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
export class ManageStockComponent implements OnInit, OnDestroy {

  @Input() products: Product[] = [];
  selectedProduct: Product | null = null;
  transactionAmount: number = 1;
  movementUnit: 'boxes' | 'units' = 'boxes';
  loadingInventory = false;
  darkStoreStockDate = '';
  darkStoreStockUnavailable = false;

  utilsSvc = inject(Utils);
  private inventorySvc = inject(GoogleSheetsInventoryService);
  private darkStoreStockSvc = inject(GoogleSheetsDarkStoreStockService);
  private inventorySub?: Subscription;

  constructor() { addIcons({ scanOutline, copyOutline, cubeOutline, informationCircleOutline }); }
  ngOnInit() {
    const initialProducts = this.products.length > 0
      ? this.products
      : this.inventorySvc.getCurrentValue();
    this.loadingInventory = initialProducts.length === 0;
    this.applyInventory(initialProducts);

    this.inventorySub = this.inventorySvc.inventory$.subscribe(products => {
      if (products.length === 0) return;
      this.applyInventory(products);
      this.loadingInventory = false;
    });

    void this.inventorySvc.loadInventory(false)
      .then(products => this.applyInventory(products))
      .catch((error: any) => {
        if (this.products.length > 0) return;
        this.utilsSvc.presentToast({
          message: error?.message || 'No se pudo cargar el inventario de Google Sheets.',
          duration: 3500,
          color: 'danger',
          position: 'middle'
        });
      })
      .finally(() => {
        this.loadingInventory = false;
      });

    // El stock DarkStore es informativo: se actualiza sin bloquear el escáner.
    void this.darkStoreStockSvc.loadLatest(false)
      .then(batch => {
        this.darkStoreStockUnavailable = false;
        this.darkStoreStockDate = batch?.snapshotDate || '';
        this.applyInventory(this.inventorySvc.getCurrentValue());
      })
      .catch(error => {
        console.warn('No se pudo cargar la referencia de stock DarkStore en Movimientos', error);
        this.darkStoreStockUnavailable = true;
      });
  }

  ngOnDestroy(): void {
    this.inventorySub?.unsubscribe();
  }

  private applyInventory(products: Product[]): void {
    const batch = this.darkStoreStockSvc.getCurrentBatch();
    this.darkStoreStockDate = batch?.snapshotDate || this.darkStoreStockDate;
    this.products = this.darkStoreStockSvc.enrichProducts(products, batch);
    if (this.selectedProduct) {
      const selectedSap = String(this.selectedProduct.sap || '').trim();
      this.selectedProduct = this.products.find(product => String(product.sap || '').trim() === selectedSap) || null;
    }
  }

  formatSnapshotDate(value: string | undefined): string {
    const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return match ? `${match[3]}/${match[2]}/${match[1]}` : 'Sin carga';
  }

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
        this.utilsSvc.presentToast({ message: `Stock de acopio insuficiente. Requieres ${computedUnits} unds y hay ${currentStock} en el pasillo de acopio.`, duration: 4000, color: 'danger', position: 'middle' });
        return;
      }
      newStock = currentStock - computedUnits;
    }



    const loading = await this.utilsSvc.loading();
    await loading.present();

    try {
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

      // El movimiento se confirma primero en Google Sheets, que es la fuente
      // autoritativa. La interfaz nunca muestra un stock que Sheets no guardó.
      await this.inventorySvc.postMovement(movement);

      if (this.selectedProduct) this.selectedProduct.stock = newStock;

      this.utilsSvc.presentToast({ message: type === 'inbound' ? `🟢 Recepción de acopio exitosa (+${computedUnits} unds)` : `🔴 Picking de acopio exitoso (-${computedUnits} unds)`, duration: 2000, color: 'success', position: 'middle' });
      this.transactionAmount = 1;
    } catch (error: any) {
      this.utilsSvc.presentToast({
        message: error?.message || 'No se pudo actualizar el stock en Google Sheets.',
        duration: 4000,
        color: 'danger',
        position: 'middle'
      });
    } finally {
      await loading.dismiss();
    }
  }

}
