import { Component, Input, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormControl, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { IonicModule, NavParams } from '@ionic/angular';
import { FirebaseService } from 'src/app/services/firebase';
import { Utils } from 'src/app/services/utils';
import { Product } from 'src/app/models/product.model';
import { HeaderComponent } from '../header/header.component';
import { CustomInputComponent } from '../custom-input/custom-input.component';

import { BarcodeScanner, BarcodeFormat } from '@capacitor-mlkit/barcode-scanning';
import { addIcons } from 'ionicons';
import {
  scanOutline, cubeOutline, documentTextOutline, barcodeOutline,
  gitCommitOutline, locationOutline, copyOutline, barChartOutline, checkmarkCircleOutline,
  appsOutline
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
  navParams = inject(NavParams);

  constructor() {
    addIcons({
      scanOutline, cubeOutline, documentTextOutline, barcodeOutline,
      gitCommitOutline, locationOutline, copyOutline, appsOutline, checkmarkCircleOutline
    });
  }

  ngOnInit() {

    this.product = this.navParams.get('product');
    this.products = this.navParams.get('products') || [];
    if (this.product) {
      this.form.patchValue(this.product);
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

      const savePromise = this.product
        ? this.FirebaseSvc.updateDocument(`${path}/${this.product.id}`, data)
        : this.FirebaseSvc.addDocument(path, data);

      savePromise.then(async () => {

        try {
          const { CapacitorHttp } = await import('@capacitor/core');
          const GOOGLE_URL = 'https://script.google.com/macros/s/AKfycbyWD_z8xRMH2VLctObdsL7SMYHDmSnyNC1jzCnPwmXoyTCXMqbU-DuPZvxxAzPPSDeh/exec';

          CapacitorHttp.post({
            url: GOOGLE_URL,
            headers: { 'Content-type': 'application/json' },
            data: {
              action: 'sync_product',
              sap: rawData.sap,
              name: rawData.name,
              ean: rawData.ean,
              dun14: rawData.dun14 || '-',
              location: rawData.location,
              stock: rawData.stock || 0,
            }
          }).catch(err => console.error('Fallo asincrono secundario en red Excel:', err));
        } catch (httpErr) {
          console.error('Error al importar CapacitorHttp localmente:', httpErr);
        }

        this.utilsSvc.dismissModal({ success: true });
        this.utilsSvc.presentToast({
          message: this.product ? 'Producto actualizado con exito' : 'Producto agregado con exito',
          duration: 1500,
          color: 'success',
          position: 'middle'
        });
      }).catch(error => {
        console.error(error);
        this.utilsSvc.presentToast({ message: error.message, duration: 2500, color: 'danger', position: 'middle' });
      }).finally(() => loading.dismiss());
    }
  }
}