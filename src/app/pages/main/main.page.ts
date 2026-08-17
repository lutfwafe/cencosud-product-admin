import { Component, inject, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { IonicModule } from '@ionic/angular';
import { RouterModule } from '@angular/router';
import { Utils } from 'src/app/services/utils';
import { FirebaseService } from 'src/app/services/firebase';
import { ManageStockComponent } from 'src/app/shared/components/manage-stock/manage-stock.component';
import { NavScrollService } from 'src/app/services/nav-scroll.service';
import { GoogleSheetsInventoryService } from 'src/app/services/google-sheets-inventory.service';
import { Subscription } from 'rxjs';
import { addIcons } from 'ionicons';
// 1. Agregamos receiptOutline a las importaciones
import {
  homeOutline,
  cubeOutline,
  logOutOutline,
  analyticsOutline,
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
export class MainPage implements OnInit, OnDestroy {

  utilsSvc = inject(Utils);
  firebaseSvc = inject(FirebaseService);
  private inventorySvc = inject(GoogleSheetsInventoryService);
  private navScrollSvc = inject(NavScrollService);
  private navVisibilitySub?: Subscription;
  isNavHidden = false;

  constructor() {
    // 2. Registramos receiptOutline para que se vea el ícono del menú de Pedidos
    addIcons({
      homeOutline,
      cubeOutline,
      logOutOutline,
      analyticsOutline,
      clipboardOutline,
      receiptOutline
    });
  }

  user() {
    return this.utilsSvc.getFromLocalStorage('user');
  }

  ngOnInit() {
    this.navVisibilitySub = this.navScrollSvc.isNavVisible$.subscribe(isVisible => {
      this.isNavHidden = !isVisible;
    });
  }

  ngOnDestroy() {
    this.navVisibilitySub?.unsubscribe();
  }

  // El stock operacional siempre se obtiene desde Google Sheets.
  async openStockMovement() {
    const user = this.utilsSvc.getFromLocalStorage('user');
    if (!user) return;

    let activeProducts = this.inventorySvc.getCurrentValue();
    try {
      activeProducts = await this.inventorySvc.loadInventory(true);
    } catch (error: any) {
      if (activeProducts.length === 0) {
        this.utilsSvc.presentToast({
          message: error?.message || 'No se pudo cargar el stock de Google Sheets.',
          duration: 3500,
          color: 'danger',
          position: 'middle'
        });
        return;
      }
    }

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
