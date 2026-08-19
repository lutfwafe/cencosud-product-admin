import { Component, Input, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormControl, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { IonicModule, NavParams } from '@ionic/angular';
import { FirebaseService } from 'src/app/services/firebase';
import { Utils } from 'src/app/services/utils';
import { Product } from 'src/app/models/product.model';
import { HeaderComponent } from '../header/header.component';
import { CustomInputComponent } from '../custom-input/custom-input.component';
import { GoogleSheetsInventoryService } from 'src/app/services/google-sheets-inventory.service';
import { GoogleSheetsDarkStoreStockService } from 'src/app/services/google-sheets-darkstore-stock.service';

import { BarcodeScanner, BarcodeFormat } from '@capacitor-mlkit/barcode-scanning';
import { addIcons } from 'ionicons';
import {
  scanOutline, cubeOutline, documentTextOutline, barcodeOutline,
  gitCommitOutline, locationOutline, copyOutline, barChartOutline, checkmarkCircleOutline,
  appsOutline, storefrontOutline
} from 'ionicons/icons';

@Component({
  selector: 'app-add-update-product',
  templateUrl: './add-update-product.component.html',
  styleUrls: ['./add-update-product.component.scss'],
  standalone: true,
  imports: [CommonModule, IonicModule, FormsModule, ReactiveFormsModule, HeaderComponent, CustomInputComponent]
})
export class AddUpdateProductComponent implements OnInit {

  @Input() product?: Product;
  @Input() products: Product[] = [];
  darkStoreReference?: Product;

  form = new FormGroup({
    id: new FormControl(''),
    name: new FormControl('', [Validators.required, Validators.minLength(4)]),
    sap: new FormControl('', [Validators.required, Validators.minLength(3)]),
    ean: new FormControl('', [Validators.required, Validators.minLength(7)]),
    dun14: new FormControl(''),
    location: new FormControl('', [Validators.required]),
    stock: new FormControl<number | null>(null, [Validators.required, Validators.min(0)]),
    unitsPerBox: new FormControl<number | null>(null, [Validators.required, Validators.min(0)])
  })

  FirebaseSvc = inject(FirebaseService);
  utilsSvc = inject(Utils)
  private inventorySvc = inject(GoogleSheetsInventoryService);
  private darkStoreStockSvc = inject(GoogleSheetsDarkStoreStockService);
  navParams = inject(NavParams);

  constructor() {
    addIcons({
      scanOutline, cubeOutline, documentTextOutline, barcodeOutline,
      gitCommitOutline, locationOutline, copyOutline, appsOutline, checkmarkCircleOutline, storefrontOutline
    });
  }

  ngOnInit() {

    this.product = this.navParams.get('product');
    this.products = this.navParams.get('products') || [];
    if (this.product) {
      this.form.patchValue(this.product);
      this.darkStoreReference = this.product;
      void this.loadDarkStoreReference();
    }
  }

  formatSnapshotDate(value: string | undefined): string {
    const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return match ? `${match[3]}/${match[2]}/${match[1]}` : 'Sin carga';
  }

  private async loadDarkStoreReference(): Promise<void> {
    if (!this.product) return;
    try {
      const batch = await this.darkStoreStockSvc.loadLatest(false);
      this.darkStoreReference = this.darkStoreStockSvc.enrichProducts([this.product], batch)[0];
    } catch (error) {
      console.warn('No se pudo actualizar la referencia DarkStore al editar el producto', error);
    }
  }

  async scanProductCode(targetField: 'ean' | 'dun14') {
    const status = await BarcodeScanner.checkPermissions();
    if (status.camera !== 'granted') {
      const request = await BarcodeScanner.requestPermissions();
      if (request.camera !== 'granted') {
        this.utilsSvc.presentToast({
          message: 'Permiso de cámara denegado. No se puede usar el escáner.',
          duration: 2500,
          color: 'danger',
          position: 'middle'
        });
        return;
      }
    }

    try {
      const { barcodes } = await BarcodeScanner.scan({
        formats: [BarcodeFormat.Ean13, BarcodeFormat.Ean8, BarcodeFormat.Itf, BarcodeFormat.Code128, BarcodeFormat.Code39]
      });

      if (barcodes.length > 0) {
        const scannedValue = barcodes[0].displayValue;

        if (targetField === 'ean') {
          this.form.controls.ean.setValue(scannedValue);
          this.form.controls.ean.markAsDirty();
          this.form.controls.ean.markAsTouched();
        } else if (targetField === 'dun14') {
          this.form.controls.dun14.setValue(scannedValue);
          this.form.controls.dun14.markAsDirty();
          this.form.controls.dun14.markAsTouched();
        }

        this.utilsSvc.presentToast({
          message: `Código detectado: ${scannedValue}`,
          duration: 1500,
          color: 'success',
          position: 'top'
        });
      }
    } catch (error) {
      console.error('Error al escanear código:', error);
      this.utilsSvc.presentToast({
        message: 'Escaneo cancelado',
        duration: 1200,
        color: 'warning',
        position: 'middle'
      });
    }
  }


  async submit() {
    if (this.form.valid) {
      const eanValue = this.form.value.ean;
      const sapValue = this.form.value.sap;

      const isDuplicate = this.products.find(p => {
        if (this.product && p.id === this.product.id) return false;
        return p.ean === eanValue || p.sap === sapValue;
      });

      if (isDuplicate) {
        this.utilsSvc.presentToast({
          message: `Error: Este SKU ya tiene asignada la ubicacion "${isDuplicate.location}"`,
          duration: 3500,
          color: 'danger',
          position: 'middle'
        });
        return;
      }

      const loading = await this.utilsSvc.loading();
      await loading.present();

      const path = 'products';
      const rawData = this.form.getRawValue();
      const data: any = { ...rawData };
      delete data.id;

      try {
        // Sheets se guarda primero para que el stock visible nunca dependa de
        // una escritura exitosa únicamente en Firebase.
        await this.inventorySvc.syncProduct(data);

        const firebaseProductData = { ...data };
        delete firebaseProductData.stock;
        const savePromise = this.product?.id
          ? this.FirebaseSvc.updateDocument(`${path}/${this.product.id}`, firebaseProductData)
          : this.FirebaseSvc.addDocument(path, firebaseProductData);
        await savePromise;

        this.utilsSvc.dismissModal({ success: true });
        this.utilsSvc.presentToast({
          message: this.product ? 'Producto actualizado con exito' : 'Producto agregado con exito',
          duration: 1500,
          color: 'success',
          position: 'middle'
        });
      } catch (error: any) {
        console.error(error);
        this.utilsSvc.presentToast({ message: error?.message || 'No se pudo guardar el producto.', duration: 3000, color: 'danger', position: 'middle' });
      } finally {
        await loading.dismiss();
      }
    }
  }
}
