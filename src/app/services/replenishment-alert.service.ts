import { Injectable } from '@angular/core';
import { DarkStoreStockBatch, DarkStoreStockItem } from 'src/app/models/darkstore-stock.model';
import {
  ReplenishmentAlert,
  ReplenishmentLocationSummary,
  ReplenishmentSourceStatus
} from 'src/app/models/replenishment-alert.model';
import { Product } from 'src/app/models/product.model';

@Injectable({ providedIn: 'root' })
export class ReplenishmentAlertService {
  readonly criticalMax = 3;
  readonly replenishmentMax = 8;
  readonly darkStoreBreakMax = 50;

  buildAlerts(products: Product[], batch: DarkStoreStockBatch | null): ReplenishmentAlert[] {
    const darkStoreBySap = new Map<string, DarkStoreStockItem>();
    (batch?.items || []).forEach(item => {
      const sap = this.normalizeSap(item.sap);
      if (sap) darkStoreBySap.set(sap, item);
    });

    return (products || [])
      .filter(product => this.hasAssignedLocation(product.location))
      .map(product => {
        const acopioStock = this.toFiniteNumber(product.stock, 0);
        const unitsPerBox = Math.max(1, this.toFiniteNumber(product.unitsPerBox, 1));
        const acopioBoxes = acopioStock / unitsPerBox;
        // La operación habla de cajas completas. Un saldo de 3,9 cajas aún
        // cuenta como 3 cajas completas y, por lo tanto, sigue siendo crítico.
        const acopioWholeBoxes = Math.max(0, Math.floor(acopioBoxes));
        const sap = this.normalizeSap(product.sap);
        const darkStoreItem = darkStoreBySap.get(sap);
        const darkStoreStock = darkStoreItem
          ? this.toFiniteNumber(darkStoreItem.stockFreeUse, 0)
          : null;
        const darkStoreTransit = darkStoreItem
          ? this.toFiniteNumber(darkStoreItem.stockTransfer, 0)
          : null;
        const acopioSeverity = acopioWholeBoxes <= this.criticalMax
          ? 'critical'
          : acopioWholeBoxes <= this.replenishmentMax
            ? 'replenishment'
            : null;
        const darkStoreBreak = darkStoreStock !== null && darkStoreStock <= this.darkStoreBreakMax;
        if (!acopioSeverity && !darkStoreBreak) return null;

        const sourceStatus = this.resolveSourceStatus(darkStoreItem, darkStoreStock, darkStoreTransit);
        const severity = acopioSeverity || 'darkstore-break';

        return {
          id: String(product.id || `sap:${sap}`),
          sap,
          name: String(product.name || darkStoreItem?.description || `SAP ${sap}`),
          location: String(product.location || '').trim().toUpperCase(),
          category: String(product.category || 'sin categoría').trim(),
          acopioStock,
          acopioBoxes,
          acopioWholeBoxes,
          unitsPerBox,
          severity,
          acopioSeverity,
          darkStoreBreak,
          darkStoreStock,
          darkStoreTransit,
          darkStoreUom: 'UNDS',
          snapshotDate: String(darkStoreItem?.snapshotDate || batch?.snapshotDate || ''),
          sourceStatus,
          actionLabel: this.getActionLabel(sourceStatus, darkStoreBreak)
        } as ReplenishmentAlert;
      })
      .filter((alert): alert is ReplenishmentAlert => Boolean(alert))
      .sort((left, right) => {
        const severityDifference = this.severityOrder(left.severity) - this.severityOrder(right.severity);
        if (severityDifference !== 0) return severityDifference;
        const stockDifference = left.acopioWholeBoxes - right.acopioWholeBoxes ||
          left.acopioBoxes - right.acopioBoxes;
        if (stockDifference !== 0) return stockDifference;
        const sourceDifference = this.sourceOrder(left.sourceStatus) - this.sourceOrder(right.sourceStatus);
        if (sourceDifference !== 0) return sourceDifference;
        return left.location.localeCompare(right.location, 'es', { numeric: true });
      });
  }

  summarizeLocations(alerts: ReplenishmentAlert[], limit = 6): ReplenishmentLocationSummary[] {
    const locations = new Map<string, ReplenishmentLocationSummary>();
    alerts.forEach(alert => {
      const current = locations.get(alert.location) || {
        location: alert.location,
        total: 0,
        critical: 0,
        replenishment: 0,
        darkStoreBreak: 0
      };
      current.total += 1;
      if (alert.acopioSeverity) current[alert.acopioSeverity] += 1;
      if (alert.darkStoreBreak) current.darkStoreBreak += 1;
      locations.set(alert.location, current);
    });

    return Array.from(locations.values())
      .sort((left, right) => right.critical - left.critical || right.total - left.total ||
        left.location.localeCompare(right.location, 'es', { numeric: true }))
      .slice(0, Math.max(1, limit));
  }

  hasAssignedLocation(value: unknown): boolean {
    const location = String(value ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLowerCase()
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ');

    if (!location) return false;
    const unassignedValues = [
      'n/a', 'na', 'null', 'undefined', 'pendiente', 'por asignar', 'sin rack', '-'
    ];
    const unassignedPrefixes = [
      'sin asignar', 'sin assignar', 'sin ubicacion', 'no asignado', 'no asignada'
    ];
    return !unassignedValues.includes(location) &&
      !unassignedPrefixes.some(prefix => location.startsWith(prefix));
  }

  private resolveSourceStatus(
    item: DarkStoreStockItem | undefined,
    darkStoreStock: number | null,
    darkStoreTransit: number | null
  ): ReplenishmentSourceStatus {
    if (!item) return 'no-data';
    if (Number(darkStoreStock) > 0) return 'available';
    if (Number(darkStoreTransit) > 0) return 'transit';
    return 'unavailable';
  }

  private getActionLabel(status: ReplenishmentSourceStatus, darkStoreBreak: boolean): string {
    if (status === 'available' && darkStoreBreak) return 'Buscar con prioridad: DarkStore con 50 unds o menos';
    if (status === 'available') return 'Buscar mercadería en DarkStore';
    if (status === 'transit') return 'Monitorear tránsito hacia el local';
    if (status === 'unavailable' && darkStoreBreak) return 'Quiebre DarkStore: sin unidades disponibles';
    if (status === 'unavailable') return 'Sin disponibilidad informada';
    return 'Revisar stock general DarkStore';
  }

  private normalizeSap(value: unknown): string {
    return String(value ?? '').trim().toUpperCase().replace(/\.0+$/, '').replace(/^0+(?=\d)/, '');
  }

  private toFiniteNumber(value: unknown, fallback: number): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  private severityOrder(value: ReplenishmentAlert['severity']): number {
    return value === 'critical' ? 0 : value === 'darkstore-break' ? 1 : 2;
  }

  private sourceOrder(value: ReplenishmentSourceStatus): number {
    return value === 'available' ? 0 : value === 'transit' ? 1 : value === 'unavailable' ? 2 : 3;
  }
}
