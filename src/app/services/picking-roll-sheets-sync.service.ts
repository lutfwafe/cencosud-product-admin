import { Injectable } from '@angular/core';
import { PickingRollClosure, PickingRollMovement } from './firebase';

export interface PickingRollSheetsSyncResult {
  total: number;
  alreadyRegistered: number;
  registeredNow: number;
}

@Injectable({
  providedIn: 'root'
})
export class PickingRollSheetsSyncService {

  async syncClosure(closure: PickingRollClosure, googleUrl: string): Promise<PickingRollSheetsSyncResult> {
    const movements = closure.movements || [];
    if (movements.length === 0) {
      return { total: movements.length, alreadyRegistered: movements.length, registeredNow: 0 };
    }

    const sheetMovements = await this.getSheetMovements(googleUrl);
    const pendingMovements = movements.filter(movement =>
      !this.hasRegisteredMovement(sheetMovements, closure.closureId, movement)
    );
    const errors: Array<{ sap: string; error: unknown }> = [];
    let registeredNow = 0;

    // Los movimientos se procesan de forma secuencial para evitar escrituras
    // simultáneas sobre la misma hoja, pero un error no detiene los SKU restantes.
    for (const movement of pendingMovements) {
      try {
        await this.postMovementWithRetry(googleUrl, closure.closureId, movement);
        registeredNow += 1;
      } catch (error) {
        errors.push({ sap: this.normalizeSap(movement.sap), error });
      }
    }

    if (errors.length > 0) {
      const failedSaps = errors.slice(0, 5).map(item => item.sap || '-').join(', ');
      const suffix = errors.length > 5 ? ` y ${errors.length - 5} más` : '';
      throw new Error(`Google Sheets no registró ${errors.length} de ${movements.length} SKU (SAP ${failedSaps}${suffix}). Los demás sí fueron procesados.`);
    }

    if (pendingMovements.length > 0) {
      const missingAfterSync = await this.findMissingMovementsWithRetry(googleUrl, closure);
      if (missingAfterSync.length > 0) {
        const missingSaps = missingAfterSync.slice(0, 5).map(item => this.normalizeSap(item.sap) || '-').join(', ');
        const suffix = missingAfterSync.length > 5 ? ` y ${missingAfterSync.length - 5} más` : '';
        throw new Error(`Google Sheets respondió correctamente, pero no confirmó ${missingAfterSync.length} de ${movements.length} SKU (SAP ${missingSaps}${suffix}).`);
      }
    }

    return {
      total: movements.length,
      alreadyRegistered: movements.length - pendingMovements.length,
      registeredNow
    };
  }

  private async findMissingMovementsWithRetry(
    googleUrl: string,
    closure: PickingRollClosure
  ): Promise<PickingRollMovement[]> {
    let missingMovements = closure.movements;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      if (attempt > 1) await this.wait(300 * attempt);
      const sheetMovements = await this.getSheetMovements(googleUrl);
      missingMovements = closure.movements.filter(movement =>
        !this.hasRegisteredMovement(sheetMovements, closure.closureId, movement)
      );
      if (missingMovements.length === 0) return [];
    }
    return missingMovements;
  }

  private async getSheetMovements(googleUrl: string): Promise<any[]> {
    const { CapacitorHttp } = await import('@capacitor/core');
    const response = await CapacitorHttp.get({ url: googleUrl });
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`No se pudo comprobar el historial de Google Sheets (HTTP ${response.status}).`);
    }

    const responseData = this.parseResponseData(response.data);
    if (Array.isArray(responseData)) return responseData;
    if (Array.isArray(responseData?.movements)) return responseData.movements;
    if (Array.isArray(responseData?.data)) return responseData.data;
    throw new Error('Google Sheets no devolvió un historial válido para comprobar el cierre.');
  }

  private async postMovementWithRetry(
    googleUrl: string,
    closureId: string,
    movement: PickingRollMovement
  ): Promise<void> {
    const { CapacitorHttp } = await import('@capacitor/core');
    const movementId = this.buildMovementId(closureId, movement);
    let lastError: unknown;

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const response = await CapacitorHttp.post({
          url: googleUrl,
          headers: { 'Content-Type': 'application/json' },
          data: { ...movement, movementId }
        });
        if (response.status < 200 || response.status >= 300) {
          throw new Error(`HTTP ${response.status}`);
        }

        const responseData = this.parseResponseData(response.data);
        if (responseData?.success === false) {
          throw new Error(responseData.message || 'Google Sheets rechazó el movimiento.');
        }
        return;
      } catch (error) {
        lastError = error;
        if (attempt < 3) await this.wait(250 * attempt);
      }
    }

    throw lastError;
  }

  private hasRegisteredMovement(
    sheetMovements: any[],
    closureId: string,
    movement: PickingRollMovement
  ): boolean {
    const movementId = this.buildMovementId(closureId, movement);
    return sheetMovements.some(sheetMovement => {
      if (String(sheetMovement?.movementId || '').trim() === movementId) return true;

      const existingClosureId = String(sheetMovement?.closureId || '').trim();
      if (existingClosureId && existingClosureId !== closureId) return false;
      if (this.normalizeSap(sheetMovement?.sap) !== this.normalizeSap(movement.sap)) return false;
      if (String(sheetMovement?.type || '').trim().toLowerCase() !== movement.type) return false;
      if (Number(sheetMovement?.amount) !== Number(movement.amount)) return false;
      if (Number(sheetMovement?.newStock) !== Number(movement.newStock)) return false;

      const existingRoll = String(sheetMovement?.rollName || '').trim();
      if (existingRoll && existingRoll !== movement.rollName) return false;
      const existingSource = String(sheetMovement?.source || '').trim();
      if (existingSource && existingSource !== movement.source) return false;

      const existingDate = this.toTimestamp(sheetMovement?.date);
      const expectedDate = this.toTimestamp(movement.date);
      return existingDate !== null && expectedDate !== null && Math.abs(existingDate - expectedDate) <= 120000;
    });
  }

  private buildMovementId(closureId: string, movement: PickingRollMovement): string {
    return [
      closureId,
      this.normalizeSap(movement.sap),
      movement.source,
      Number(movement.amount),
      Number(movement.newStock)
    ].join('|');
  }

  private normalizeSap(value: unknown): string {
    const raw = String(value ?? '').trim().toUpperCase();
    return raw.replace(/\.0+$/, '').replace(/^0+(?=\d)/, '');
  }

  private toTimestamp(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    const numericValue = Number(value);
    if (Number.isFinite(numericValue) && String(value ?? '').trim() !== '') return numericValue;
    const parsedDate = Date.parse(String(value ?? ''));
    return Number.isFinite(parsedDate) ? parsedDate : null;
  }

  private parseResponseData(data: any): any {
    if (typeof data !== 'string') return data;
    const trimmedData = data.trim();
    if (!trimmedData) return null;
    try {
      return JSON.parse(trimmedData);
    } catch {
      return data;
    }
  }

  private wait(milliseconds: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, milliseconds));
  }
}
