import { Injectable, inject } from '@angular/core';
import { LoadingController, ModalController, ModalOptions, ToastController, ToastOptions } from '@ionic/angular';
import { Router } from '@angular/router';


@Injectable({
  providedIn: 'root',
})
export class Utils {

  loadingCtrl = inject(LoadingController);
  toastCtrl = inject(ToastController);
  modalCtrl = inject(ModalController);
  router = inject(Router)




  //===== Loading =====
  loading() {
    return this.loadingCtrl.create({
      spinner: 'crescent'
    });
  }

  //===== Toast =====
  async presentToast(opts?: ToastOptions) {
    const toast = await this.toastCtrl.create(opts);
    toast.present();
  }


  //===== Enruta a cualquier pagina disponible =====
  routerLink(url: string) {
    return this.router.navigateByUrl(url);
  }

  //==== Guardar un elemento en el localStorage ====
  saveInLocalStorage(key: string, value: any) {
    return localStorage.setItem(key, JSON.stringify(value));
  }

  //==== Obtiene un elemento desde localstorage ====
  getFromLocalStorage(key: string) {
    const item = localStorage.getItem(key);
    if (!item || item === 'undefined' || item === 'null') {
      return null;
    }
    try {
      return JSON.parse(item);
    } catch (error) {
      return null;
    }
  }

  // ============ Modal ============
  async presentModal(opts: ModalOptions) {
    const modal = await this.modalCtrl.create(opts);
    await modal.present();

    const { data } = await modal.onWillDismiss()
    if (data) return data;
  }

  dismissModal(data?: any) {
    return this.modalCtrl.dismiss(data);
  }



}
