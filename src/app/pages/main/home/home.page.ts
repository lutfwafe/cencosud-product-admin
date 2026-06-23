import { CommonModule } from '@angular/common';
import { Component, inject, OnInit, OnDestroy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonicModule } from '@ionic/angular';
import { FirebaseService } from 'src/app/services/firebase';
import { Utils } from 'src/app/services/utils';
import { AddUpdateProductComponent } from 'src/app/shared/components/add-update-product/add-update-product.component';
import { SharedModule } from 'src/app/shared/shared-module';
import { Product } from 'src/app/models/product.model';
import { User } from 'src/app/models/user.model';
import { addIcons } from 'ionicons';
import { Subscription } from 'rxjs';
import {
  add, createOutline, trashOutline, cubeOutline, alertCircleOutline,
  documentTextOutline, barcodeOutline, locationOutline, listOutline, searchOutline, scanOutline
} from 'ionicons/icons';

import { BarcodeScanner, BarcodeFormat } from '@capacitor-mlkit/barcode-scanning';
import { ManageStockComponent } from 'src/app/shared/components/manage-stock/manage-stock.component';

@Component({
  selector: 'app-home',
  templateUrl: './home.page.html',
  styleUrls: ['./home.page.scss'],
  standalone: true,
  imports: [IonicModule, CommonModule, FormsModule, SharedModule]
})
export class HomePage implements OnInit, OnDestroy {

  firebaseSvc = inject(FirebaseService);
  utilsSvc = inject(Utils);

  products: Product[] = [];
  loadingProducts: boolean = true;
  searchQuery: string = '';

  private productsSub!: Subscription;

  constructor() {
    addIcons({
      add, createOutline, trashOutline, cubeOutline, alertCircleOutline,
      documentTextOutline, barcodeOutline, locationOutline, listOutline, searchOutline, scanOutline
    });
  }

  ngOnInit() {
    // Mantener vacío o para configuraciones globales que no consuman base de datos.
  }

  // 📥 SE ACTIVA AL ENTRAR A LA PANTALLA
  ionViewWillEnter() {
    // 1. Encendemos el interceptor de datos 
    // (Si ya estaba abierto en segundo plano, el seguro "if return" del servicio evita reconectarlo: 0 LECTURAS)
    this.firebaseSvc.initProductsListener();

    // 2. Nos acoplamos al flujo reactivo global
    this.loadingProducts = true;
    this.productsSub = this.firebaseSvc.products$.subscribe({
      next: (updatedInventory) => {
        this.products = updatedInventory;
        this.loadingProducts = false;
      },
      error: (err) => {
        console.error(err);
        this.loadingProducts = false;
      }
    });
  }

  // 📤 SE ACTIVA AL SALIR DE LA PANTALLA
  ionViewWillLeave() {
    // Desenganchamos la interfaz de Angular para liberar memoria RAM
    if (this.productsSub) {
      this.productsSub.unsubscribe();
    }

    // 🟢 CORREGIDO PARA BLINDAR EL CONSUMO:
    // ELIMINAMOS la línea que desconectaba el listener nativo de Firebase.
    // Al dejarlo vivo, la app no pierde el token de red y no re-descarga todo al volver.
  }

  ngOnDestroy() {
    if (this.productsSub) this.productsSub.unsubscribe();
  }

  user(): User {
    return this.utilsSvc.getFromLocalStorage('user');
  }

  get filteredProducts(): Product[] {
    if (!this.searchQuery.trim()) return this.products;
    const query = this.searchQuery.toLowerCase().trim();
    return this.products.filter(product => {
      return (
        product.name.toLowerCase().includes(query) ||
        product.sap.toLowerCase().includes(query) ||
        product.ean.toLowerCase().includes(query) ||
        (product.dun14 && product.dun14.toLowerCase().includes(query))
      );
    });
  }

  async scanToSearch() {
    const status = await BarcodeScanner.checkPermissions();
    if (status.camera !== 'granted') await BarcodeScanner.requestPermissions();
    try {
      const { barcodes } = await BarcodeScanner.scan({
        formats: [BarcodeFormat.Ean13, BarcodeFormat.Ean8, BarcodeFormat.Itf, BarcodeFormat.Code128, BarcodeFormat.Code39]
      });
      if (barcodes.length > 0) {
        this.searchQuery = barcodes[0].displayValue;
      }
    } catch (error) {
      console.error(error);
    }
  }

  // 🟢 REFRESH SEGURO: Al ser tiempo real permanente, los datos caen solos de inmediato.
  // Dejamos el tirón como algo estético para que el usuario no sature la red forzando re-descargas.
  doRefresh(event: any) {
    setTimeout(() => {
      event.target.complete();
    }, 500);
  }

  signOut() {
    this.firebaseSvc.signOut();
  }

  getTotalStock() {
    return this.products.reduce((sum, product) => sum + Number(product.stock || 0), 0);
  }

  async addUpdateProduct(product?: Product) {
    await this.utilsSvc.presentModal({
      component: AddUpdateProductComponent,
      cssClass: 'add-update-modal',
      componentProps: { product, products: this.products }
    });
  }

  async openManageStock() {
    await this.utilsSvc.presentModal({
      component: ManageStockComponent,
      cssClass: 'add-update-modal',
      componentProps: { products: this.products }
    });
  }

  confirmDeleteProduct(product: Product) {
    this.utilsSvc.presentToast({
      message: `¿Eliminar "${product.name}"?`,
      duration: 4000,
      color: 'warning',
      position: 'middle',
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        { text: 'Eliminar', handler: () => { this.deleteProduct(product); } }
      ]
    });
  }

  async deleteProduct(product: Product) {
    const path = `products/${product.id}`;
    const loading = await this.utilsSvc.loading();
    await loading.present();

    this.firebaseSvc.deleteDocument(path).catch(error => {
      this.utilsSvc.presentToast({ message: error.message, duration: 2500, color: 'danger', position: 'middle' });
    }).finally(() => {
      loading.dismiss();
    });
  }
}