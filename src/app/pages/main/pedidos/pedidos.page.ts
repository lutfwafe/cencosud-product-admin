import { Component, OnInit } from '@angular/core';
import { addIcons } from 'ionicons';
import {
  storefrontOutline, arrowBackOutline, cubeOutline,
  checkmarkCircleOutline, archiveOutline, addCircleOutline,
  copyOutline, documentTextOutline
} from 'ionicons/icons';
import { Utils } from 'src/app/services/utils';

@Component({
  selector: 'app-pedidos',
  templateUrl: './pedidos.page.html',
  styleUrls: ['./pedidos.page.scss'],
  standalone: false
})
export class PedidosPage implements OnInit {
  GOOGLE_URL = 'https://script.google.com/macros/s/AKfycbyWD_z8xRMH2VLctObdsL7SMYHDmSnyNC1jzCnPwmXoyTCXMqbU-DuPZvxxAzPPSDeh/exec';

  loading: boolean = true;
  rawOrders: any[] = [];
  localesGroup: any[] = [];
  selectedLocalGroup: any = null;

  // Control de pestañas en el detalle: 'pendientes' | 'rolls'
  activeTab: string = 'pendientes';

  // Lista dinámica de Rolls activos para el local seleccionado
  activeRollsList: string[] = [];
  selectedRollToInspect: string = '';

  // Estados locales para los inputs de cada tarjeta
  pickedAmounts: { [rowIndex: number]: number } = {};
  selectedRolls: { [rowIndex: number]: string } = {};

  // Diccionario dinámico de nombres de locales
  localDictionary: { [code: string]: string } = {};

  constructor(private utilsSvc: Utils) {
    addIcons({
      storefrontOutline, arrowBackOutline, cubeOutline,
      checkmarkCircleOutline, archiveOutline, addCircleOutline,
      copyOutline, documentTextOutline
    });
  }

  ngOnInit() { }

  ionViewWillEnter() {
    this.fetchOrdersAndLocalesFromDrive();
  }

  async fetchOrdersAndLocalesFromDrive() {
    this.loading = true;
    try {
      const { CapacitorHttp } = await import('@capacitor/core');

      // 1. Obtener catálogo de locales
      try {
        const resLocales = await CapacitorHttp.get({
          url: `${this.GOOGLE_URL}?action=getLocales`
        });
        const localesData = typeof resLocales.data === 'string' ? JSON.parse(resLocales.data) : resLocales.data;

        if (Array.isArray(localesData)) {
          this.localDictionary = {};
          localesData.forEach((item: any) => {
            if (item.centro && item.nombre) {
              const cleanKey = String(item.centro).trim().toUpperCase();
              this.localDictionary[cleanKey] = String(item.nombre).trim();
            }
          });
        }
      } catch (errLoc) {
        console.warn('Error cargando locales:', errLoc);
      }

      // 2. Obtener lista de pedidos
      const response = await CapacitorHttp.get({
        url: `${this.GOOGLE_URL}?action=getOrders`
      });
      const data = typeof response.data === 'string' ? JSON.parse(response.data) : response.data;
      this.rawOrders = data || [];

      // Inicializar valores por defecto para respuesta
      this.rawOrders.forEach(item => {
        if (!this.pickedAmounts[item.rowIndex]) {
          this.pickedAmounts[item.rowIndex] = item.ctdReparto || 1;
        }
      });

      this.groupOrdersByLocal();
    } catch (error) {
      console.error('Error al sincronizar datos con Drive:', error);
    } finally {
      this.loading = false;
    }
  }

  groupOrdersByLocal() {
    const groups: { [key: string]: any } = {};

    this.rawOrders.forEach(order => {
      const provUpper = String(order.proveedor || '').trim().toUpperCase();
      const ceUpper = String(order.ce || '').trim().toUpperCase();

      const groupKey = `${ceUpper}_${provUpper}`;

      const nomProv = this.localDictionary[provUpper] || order.nombreLocal || `Proveedor ${provUpper}`;
      const nomCe = this.localDictionary[ceUpper] || `Centro ${ceUpper}`;

      if (!groups[groupKey]) {
        groups[groupKey] = {
          codigo: groupKey,
          ce: ceUpper,
          proveedor: provUpper,
          nombreProveedor: nomProv,
          nombreCe: nomCe,
          items: []
        };
      }
      groups[groupKey].items.push(order);
    });

    this.localesGroup = Object.keys(groups).map(key => groups[key]);

    // Mantener selección si el usuario está dentro de un local
    if (this.selectedLocalGroup) {
      const activeGroup = this.localesGroup.find(g => g.codigo === this.selectedLocalGroup.codigo);
      if (activeGroup) {
        this.selectedLocalGroup = activeGroup;
        this.updateActiveRollsForSelectedLocal();
      }
    }
  }

  selectLocal(localGroup: any) {
    this.selectedLocalGroup = localGroup;
    this.activeTab = 'pendientes';
    this.updateActiveRollsForSelectedLocal();
  }

  updateActiveRollsForSelectedLocal() {
    if (!this.selectedLocalGroup) return;

    const usedRolls = new Set<string>();

    this.selectedLocalGroup.items.forEach((item: any) => {
      if (item.roll && item.roll.trim() !== '') {
        usedRolls.add(item.roll.trim());
      }
    });

    if (usedRolls.size === 0) {
      usedRolls.add('Roll 1');
    }

    this.activeRollsList = Array.from(usedRolls).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    this.selectedLocalGroup.items.forEach((item: any) => {
      if (!this.selectedRolls[item.rowIndex]) {
        this.selectedRolls[item.rowIndex] = this.activeRollsList[0];
      }
    });

    if (!this.selectedRollToInspect && this.activeRollsList.length > 0) {
      this.selectedRollToInspect = this.activeRollsList[0];
    }
  }

  onRollSelectChange(rowIndex: number, event: any) {
    const value = event.detail.value;

    if (value === 'NEW_ROLL') {
      const nextNum = this.activeRollsList.length + 1;
      const newRollName = `Roll ${nextNum}`;

      if (!this.activeRollsList.includes(newRollName)) {
        this.activeRollsList.push(newRollName);
      }

      this.selectedRolls[rowIndex] = newRollName;
      this.utilsSvc.presentToast({
        message: `Se ha creado el ${newRollName}`,
        color: 'primary', duration: 2000, position: 'top'
      });
    }
  }

  getPendingItems(items: any[]): any[] {
    return items.filter(i => !i.roll || i.roll.trim() === '');
  }

  getPendingItemsCount(items: any[]): number {
    return this.getPendingItems(items).length;
  }

  getItemsInRoll(rollName: string): any[] {
    if (!this.selectedLocalGroup) return [];
    return this.selectedLocalGroup.items.filter((i: any) => i.roll === rollName);
  }

  getRollItemsCount(rollName: string): number {
    return this.getItemsInRoll(rollName).length;
  }

  getRollTotalUnits(rollName: string): number {
    return this.getItemsInRoll(rollName).reduce((sum, item) => sum + Number(item.ctdEntr || 0), 0);
  }

  // =========================================================================
  // EXTRACCIÓN A PORTAPAPELES PARA SAP
  // =========================================================================

  // Copia la lista de códigos SAP únicos del Roll en líneas independientes
  copyRollSaps() {
    if (!this.selectedRollToInspect) return;

    const items = this.getItemsInRoll(this.selectedRollToInspect);
    const saps = Array.from(new Set(items.map((i: any) => String(i.articulo).trim()))).filter(Boolean);

    if (saps.length === 0) {
      this.utilsSvc.presentToast({ message: 'No hay artículos SAP en este Roll', color: 'warning', duration: 2000, position: 'middle' });
      return;
    }

    const textToCopy = saps.join('\n');
    this.executeCopyToClipboard(textToCopy, `¡Copiados ${saps.length} códigos SAP al portapapeles!`);
  }

  // Copia la lista de Órdenes de Compra / Docs únicos del Roll en líneas independientes
  copyRollDocs() {
    if (!this.selectedRollToInspect) return;

    const items = this.getItemsInRoll(this.selectedRollToInspect);
    const docs = Array.from(new Set(items.map((i: any) => String(i.docCompra).trim()))).filter(Boolean);

    if (docs.length === 0) {
      this.utilsSvc.presentToast({ message: 'No hay Documentos de Compra en este Roll', color: 'warning', duration: 2000, position: 'middle' });
      return;
    }

    const textToCopy = docs.join('\n');
    this.executeCopyToClipboard(textToCopy, `¡Copiados ${docs.length} Documentos de Compra al portapapeles!`);
  }

  private executeCopyToClipboard(text: string, successMessage: string) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => {
        this.utilsSvc.presentToast({ message: successMessage, color: 'success', duration: 2500, position: 'top' });
      }).catch(() => this.fallbackCopy(text, successMessage));
    } else {
      this.fallbackCopy(text, successMessage);
    }
  }

  private fallbackCopy(text: string, successMessage: string) {
    const textArea = document.createElement('textarea');
    textArea.value = text;
    document.body.appendChild(textArea);
    textArea.select();
    try {
      document.execCommand('copy');
      this.utilsSvc.presentToast({ message: successMessage, color: 'success', duration: 2500, position: 'top' });
    } catch (e) {
      this.utilsSvc.presentToast({ message: 'No se pudo acceder al portapapeles', color: 'danger', duration: 2500, position: 'middle' });
    } finally {
      document.body.removeChild(textArea);
    }
  }

  // CONFIRMAR PICKING DE UN ITEM
  async confirmPickItem(item: any) {
    const amountToPick = Number(this.pickedAmounts[item.rowIndex]);
    const rollSelected = this.selectedRolls[item.rowIndex] || 'Roll 1';

    if (!amountToPick || amountToPick <= 0) {
      this.utilsSvc.presentToast({ message: 'Ingresa una cantidad válida mayor a 0', color: 'warning', duration: 2500, position: 'middle' });
      return;
    }

    if (amountToPick > item.ctdReparto) {
      this.utilsSvc.presentToast({ message: `No puedes ingresar más de las ${item.ctdReparto} unidades solicitadas`, color: 'danger', duration: 3000, position: 'middle' });
      return;
    }

    const loading = await this.utilsSvc.loading();
    await loading.present();

    try {
      const { CapacitorHttp } = await import('@capacitor/core');

      await CapacitorHttp.post({
        url: this.GOOGLE_URL,
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        data: {
          action: 'pick_order_item',
          rowIndex: item.rowIndex,
          pickedAmount: amountToPick,
          rollName: rollSelected
        }
      });

      this.utilsSvc.presentToast({
        message: `¡Guardado! ${amountToPick} unds asignadas a ${rollSelected}`,
        color: 'success', duration: 2500, position: 'middle'
      });

      await this.fetchOrdersAndLocalesFromDrive();
    } catch (error: any) {
      console.error(error);
      this.utilsSvc.presentToast({ message: 'Error de conexión al guardar en Drive', color: 'danger', duration: 3000, position: 'middle' });
    } finally {
      loading.dismiss();
    }
  }
}