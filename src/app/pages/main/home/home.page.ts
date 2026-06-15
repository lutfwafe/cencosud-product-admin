import { CommonModule } from '@angular/common';
import { Component, inject, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonicModule } from '@ionic/angular';
import { FirebaseService } from 'src/app/services/firebase';
import { Utils } from 'src/app/services/utils';
import { AddUpdateProductComponent } from 'src/app/shared/components/add-update-product/add-update-product.component';
import { SharedModule } from 'src/app/shared/shared-module';
import { Product } from 'src/app/models/product.model';
import { User } from 'src/app/models/user.model';
import { addIcons } from 'ionicons';
import {
  add, createOutline, trashOutline, cubeOutline, alertCircleOutline,
  documentTextOutline, barcodeOutline, locationOutline, listOutline, searchOutline, scanOutline
} from 'ionicons/icons';

import { BarcodeScanner, BarcodeFormat } from '@capacitor-mlkit/barcode-scanning';

// IMPORTAMOS EL NUEVO COMPONENTE DE GESTIÓN DE STOCK
import { ManageStockComponent } from 'src/app/shared/components/manage-stock/manage-stock.component';

@Component({
  selector: 'app-home',
  templateUrl: './home.page.html',
  styleUrls: ['./home.page.scss'],
  standalone: true,
  imports: [IonicModule, CommonModule, FormsModule, SharedModule]
})
export class HomePage implements OnInit {

  firebaseSvc = inject(FirebaseService);
  utilsSvc = inject(Utils);

  products: Product[] = [];
  loadingProducts: boolean = true;

  searchQuery: string = '';

  constructor() {
    addIcons({
      add, createOutline, trashOutline, cubeOutline, alertCircleOutline,
      documentTextOutline, barcodeOutline, locationOutline, listOutline, searchOutline, scanOutline
    });
  }

  ngOnInit() { }

  ionViewWillEnter() {
    this.getProducts();
  }

  user(): User {
    return this.utilsSvc.getFromLocalStorage('user');
  }

  // 1. CARGA DE PRODUCTOS CON TOAST DE AUDITORÍA
  getProducts() {
    const currentUser = this.user();
    if (!currentUser || !currentUser.uid) {
      this.loadingProducts = false;
      this.signOut();
      return;
    }

    this.loadingProducts = true;
    const path = 'products'; // Colección unificada compartida

    this.firebaseSvc.getCollection(path).then(res => {
      this.products = res.docs.map(doc => {
        return {
          id: doc.id,
          ...doc.data()
        } as Product;
      });
      this.loadingProducts = false;

      // 👇 ALERTA VISUAL: Te confirmará en pantalla cuántos ítems detectó tu teléfono 👇
      this.utilsSvc.presentToast({
        message: `📦 Inventario sincronizado. Productos leídos: ${res.docs.length}`,
        duration: 2500,
        color: 'success',
        position: 'bottom'
      });

    }).catch(error => {
      console.error(error);
      this.loadingProducts = false;

      // 👇 Si llega a ocurrir un problema de red en el dispositivo, lo verás al instante 👇
      this.utilsSvc.presentToast({
        message: `⚠️ Error al cargar inventario: ${error.message || error}`,
        duration: 4000,
        color: 'danger',
        position: 'bottom'
      });
    });
  }

  get filteredProducts(): Product[] {
    if (!this.searchQuery.trim()) {
      return this.products;
    }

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
    if (status.camera !== 'granted') {
      await BarcodeScanner.requestPermissions();
    }

    try {
      const { barcodes } = await BarcodeScanner.scan({
        formats: [BarcodeFormat.Ean13, BarcodeFormat.Ean8, BarcodeFormat.Itf]
      });

      if (barcodes.length > 0) {
        this.searchQuery = barcodes[0].displayValue;

        this.utilsSvc.presentToast({
          message: `Filtrado por código: ${this.searchQuery}`,
          duration: 1500,
          color: 'success',
          position: 'top'
        });
      }
    } catch (error) {
      console.error('Error al escanear para búsqueda:', error);
    }
  }

  // 2. CONTROL DE REFRESCO MANUAL (PULL-TO-REFRESH)
  doRefresh(event: any) {
    const path = 'products';

    this.firebaseSvc.getCollection(path).then(res => {
      this.products = res.docs.map(doc => {
        return {
          id: doc.id,
          ...doc.data()
        } as Product;
      });
      event.target.complete();
    }).catch(error => {
      console.error(error);
      event.target.complete();
    });
  }

  signOut() {
    this.firebaseSvc.signOut();
  }

  getTotalStock() {
    return this.products.reduce((sum, product) => sum + Number(product.stock || 0), 0);
  }

  async addUpdateProduct(product?: Product) {
    const res = await this.utilsSvc.presentModal({
      component: AddUpdateProductComponent,
      cssClass: 'add-update-modal',
      componentProps: {
        product,
        products: this.products
      }
    });

    if (res && res.success) {
      this.getProducts();
    }
  }

  async openManageStock() {
    await this.utilsSvc.presentModal({
      component: ManageStockComponent,
      cssClass: 'add-update-modal',
      componentProps: {
        products: this.products
      }
    });

    this.getProducts();
  }

  confirmDeleteProduct(product: Product) {
    this.utilsSvc.presentToast({
      message: `¿Eliminar "${product.name}"?`,
      duration: 4000,
      color: 'warning',
      position: 'middle',
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        {
          text: 'Eliminar',
          handler: () => { this.deleteProduct(product); }
        }
      ]
    });
  }

  // 3. ELIMINACIÓN DE UN SKU EN LA RAÍZ GLOBAL
  async deleteProduct(product: Product) {
    const path = `products/${product.id}`;

    const loading = await this.utilsSvc.loading();
    await loading.present();

    this.firebaseSvc.deleteDocument(path).then(async () => {
      this.products = this.products.filter(p => p.id !== product.id);
      this.utilsSvc.presentToast({
        message: 'Producto eliminado exitosamente',
        duration: 1500,
        color: 'success',
        position: 'middle',
        icon: 'checkmark-circle-outline'
      });
    }).catch(error => {
      console.error(error);
      this.utilsSvc.presentToast({
        message: error.message,
        duration: 2500,
        color: 'danger',
        position: 'middle',
        icon: 'alert-circle-outline'
      });
    }).finally(() => {
      loading.dismiss();
    });
  }
}