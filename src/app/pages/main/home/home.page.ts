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
import { add, createOutline, trashOutline, walletOutline, cubeOutline, alertCircleOutline, documentTextOutline, barcodeOutline, locationOutline, listOutline } from 'ionicons/icons';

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

  constructor() {
    addIcons({ add, createOutline, trashOutline, cubeOutline, alertCircleOutline, documentTextOutline, barcodeOutline, locationOutline, listOutline });
  }

  ngOnInit() {
  }

  ionViewWillEnter() {
    this.getProducts();
  }

  // ==== Obtener datos del usuario desde LocalStorage ====
  user(): User {
    return this.utilsSvc.getFromLocalStorage('user');
  }

  // ==== Obtener lista de productos de Firestore ====
  getProducts() {
    const currentUser = this.user();

    // 👇 Si no hay un usuario válido, evitamos el choque del código
    if (!currentUser || !currentUser.uid) {
      this.loadingProducts = false;
      this.signOut();
      return;
    }

    this.loadingProducts = true;
    const path = `users/${currentUser.uid}/products`;

    this.firebaseSvc.getCollection(path).then(res => {
      this.products = res.docs.map(doc => {
        return {
          id: doc.id,
          ...doc.data()
        } as Product;
      });
      this.loadingProducts = false;
    }).catch(error => {
      console.error(error);
      this.loadingProducts = false;
    });
  }

  // ==== Pull-to-Refresh ====
  doRefresh(event: any) {
    const path = `users/${this.user().uid}/products`;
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

  // ==== Cerrar sesión ====
  signOut() {
    this.firebaseSvc.signOut();
  }


  //  AGREGA esta función para sumar las unidades totales del inventario:
  getTotalStock() {
    return this.products.reduce((sum, product) => sum + (product.stock || 0), 0);
  }

  // ==== Abrir modal para agregar o actualizar producto ====
  async addUpdateProduct(product?: Product) {
    const res = await this.utilsSvc.presentModal({
      component: AddUpdateProductComponent,
      cssClass: 'add-update-modal',
      componentProps: { product }
    });

    // Si el modal retorna una confirmación de éxito, recargamos la lista
    if (res && res.success) {
      this.getProducts();
    }
  }

  // ==== Confirmar eliminación de un producto ====
  confirmDeleteProduct(product: Product) {
    this.utilsSvc.presentToast({
      message: `¿Eliminar "${product.name}"?`,
      duration: 4000,
      color: 'warning',
      position: 'middle',
      buttons: [
        {
          text: 'Cancelar',
          role: 'cancel'
        },
        {
          text: 'Eliminar',
          handler: () => {
            this.deleteProduct(product);
          }
        }
      ]
    });
  }

  // ==== Eliminar producto de Firestore ====
  async deleteProduct(product: Product) {
    const path = `users/${this.user().uid}/products/${product.id}`;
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
