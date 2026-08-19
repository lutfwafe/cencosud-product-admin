import { Component, inject, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { IonicModule } from '@ionic/angular';
import { RouterModule } from '@angular/router';
import { Utils } from 'src/app/services/utils';
import { FirebaseService } from 'src/app/services/firebase';
import { ManageStockComponent } from 'src/app/shared/components/manage-stock/manage-stock.component';
import { NavScrollService } from 'src/app/services/nav-scroll.service';
import { GoogleSheetsInventoryService } from 'src/app/services/google-sheets-inventory.service';
import { ReplenishmentAlertService } from 'src/app/services/replenishment-alert.service';
import { GoogleSheetsDarkStoreStockService } from 'src/app/services/google-sheets-darkstore-stock.service';
import { combineLatest, Subscription } from 'rxjs';
import { addIcons } from 'ionicons';
// 1. Agregamos receiptOutline a las importaciones
import {
  homeOutline,
  cubeOutline,
  logOutOutline,
  analyticsOutline,
  clipboardOutline,
  receiptOutline,
  alertCircleOutline,
  chevronBackOutline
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
  private replenishmentAlertSvc = inject(ReplenishmentAlertService);
  private darkStoreStockSvc = inject(GoogleSheetsDarkStoreStockService);
  private navScrollSvc = inject(NavScrollService);
  private navVisibilitySub?: Subscription;
  private inventoryAlertSub?: Subscription;
  isNavHidden = false;
  openingStockMovement = false;
  stockAlertCount = 0;

  constructor() {
    // 2. Registramos receiptOutline para que se vea el ícono del menú de Pedidos
    addIcons({
      homeOutline,
      cubeOutline,
      logOutOutline,
      analyticsOutline,
      clipboardOutline,
      receiptOutline,
      alertCircleOutline,
      chevronBackOutline
    });
  }

  user() {
    return this.utilsSvc.getFromLocalStorage('user');
  }

  userInitial() {
    const currentUser = this.user();
    const identity = currentUser?.name || currentUser?.email || 'D';
    return identity.charAt(0).toUpperCase();
  }

  userRoleLabel() {
    const role = this.user()?.role;
    const labels: Record<string, string> = {
      admin: 'Administrador',
      movilizador: 'Movilizador',
      backoffice: 'Backoffice'
    };

    return labels[role] || 'Usuario DarkStore';
  }

  ngOnInit() {
    this.navVisibilitySub = this.navScrollSvc.isNavVisible$.subscribe(isVisible => {
      this.isNavHidden = !isVisible;
    });
    this.inventoryAlertSub = combineLatest([
      this.inventorySvc.inventory$,
      this.darkStoreStockSvc.latest$
    ]).subscribe(([products, batch]) => {
      this.stockAlertCount = this.replenishmentAlertSvc.buildAlerts(products, batch).length;
    });

    // Calentar el inventario apenas entra a la zona operativa. Si existe caché
    // local esto es instantáneo; si no, la consulta ocurre en segundo plano y
    // el modal de Movimientos ya tendrá datos cuando el usuario lo abra.
    void this.inventorySvc.loadInventory(false).catch(error => {
      console.warn('No se pudo precargar el inventario operativo', error);
    });
    void this.darkStoreStockSvc.loadLatest(false).catch(error => {
      console.warn('No se pudo precargar Stock DarkStore', error);
    });
  }

  ngOnDestroy() {
    this.navVisibilitySub?.unsubscribe();
    this.inventoryAlertSub?.unsubscribe();
  }

  // El stock operacional siempre se obtiene desde Google Sheets.
  async openStockMovement() {
    const user = this.utilsSvc.getFromLocalStorage('user');
    if (!user || this.openingStockMovement) return;

    // Abrir primero y sincronizar después: la red nunca debe hacer que el botón
    // parezca inactivo ni provocar que el usuario tenga que tocarlo varias veces.
    this.openingStockMovement = true;
    const activeProducts = this.inventorySvc.getCurrentValue();
    this.inventorySvc.refreshInBackground();
    try {
      await this.utilsSvc.presentModal({
        component: ManageStockComponent,
        cssClass: 'add-update-modal',
        componentProps: { products: activeProducts }
      });
    } finally {
      this.openingStockMovement = false;
    }
  }

  signOut() {
    this.firebaseSvc.signOut();
  }
}
