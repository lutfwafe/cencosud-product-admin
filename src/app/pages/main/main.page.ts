import { Component, inject, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { IonicModule } from '@ionic/angular';
import { RouterModule } from '@angular/router';
import { Utils } from 'src/app/services/utils';
import { FirebaseService } from 'src/app/services/firebase';
import { Product } from 'src/app/models/product.model';
import { ManageStockComponent } from 'src/app/shared/components/manage-stock/manage-stock.component';
import { addIcons } from 'ionicons';
// 1. Agregamos receiptOutline a las importaciones
import {
  homeOutline,
  cubeOutline,
  logOutOutline,
  analyticsOutline,
  pieChartOutline,
  clipboardOutline,
  receiptOutline
} from 'ionicons/icons';

@Component({
  selector: 'app-main',
  templateUrl: './main.page.html',
  styleUrls: ['./main.page.scss'],
  standalone: true,
  imports: [IonicModule, CommonModule, RouterModule]
})
export class MainPage implements OnInit {

  utilsSvc = inject(Utils);
  firebaseSvc = inject(FirebaseService);

  constructor() {
    // 2. Registramos receiptOutline para que se vea el ícono del menú de Pedidos
    addIcons({
      homeOutline,
      cubeOutline,
      logOutOutline,
      analyticsOutline,
      pieChartOutline,
      clipboardOutline,
      receiptOutline
    });
  }

  user() {
    return this.utilsSvc.getFromLocalStorage('user');
  }

  ngOnInit() { }

  // Sincroniza desde la colección pública central
  async openStockMovement() {
    const user = this.utilsSvc.getFromLocalStorage('user');
    if (!user) return;

    // CONSUMO: 0 LECTURAS ADICIONALES. Lee directamente el arreglo guardado en memoria
    const activeProducts = this.firebaseSvc.getProductsCurrentValue();

    await this.utilsSvc.presentModal({
      component: ManageStockComponent,
      cssClass: 'add-update-modal',
      componentProps: { products: activeProducts }
    });
  }

  signOut() {
    this.firebaseSvc.signOut();
  }
}