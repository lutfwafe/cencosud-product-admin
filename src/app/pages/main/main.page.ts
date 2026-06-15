import { Component, inject, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { IonicModule } from '@ionic/angular';
import { RouterModule } from '@angular/router';
import { Utils } from 'src/app/services/utils';
import { FirebaseService } from 'src/app/services/firebase';
import { Product } from 'src/app/models/product.model';
import { ManageStockComponent } from 'src/app/shared/components/manage-stock/manage-stock.component';
import { addIcons } from 'ionicons';
// 👇 CAMBIO 1: Importamos analyticsOutline junto a los otros iconos
import { homeOutline, cubeOutline, logOutOutline, analyticsOutline } from 'ionicons/icons';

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
    // 👇 CAMBIO 2: Registramos analyticsOutline dentro de addIcons para que el HTML lo reconozca
    addIcons({ homeOutline, cubeOutline, logOutOutline, analyticsOutline });
  }

  ngOnInit() { }

  // Sincroniza desde la colección pública central
  async openStockMovement() {
    const user = this.utilsSvc.getFromLocalStorage('user');
    if (!user) return;

    const loading = await this.utilsSvc.loading();
    await loading.present();

    const path = 'products';

    this.firebaseSvc.getCollection(path).then(async (res) => {
      const activeProducts = res.docs.map(doc => ({ id: doc.id, ...doc.data() } as Product));
      loading.dismiss();

      await this.utilsSvc.presentModal({
        component: ManageStockComponent,
        cssClass: 'add-update-modal',
        componentProps: { products: activeProducts }
      });
    }).catch(error => {
      console.error(error);
      loading.dismiss();
    });
  }

  signOut() {
    this.firebaseSvc.signOut();
  }
}