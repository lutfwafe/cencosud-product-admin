export type AcopioAlertSeverity = 'critical' | 'replenishment';

export type ReplenishmentSeverity = AcopioAlertSeverity | 'darkstore-break';

export type ReplenishmentSourceStatus =
  | 'available'
  | 'transit'
  | 'unavailable'
  | 'no-data';

export interface ReplenishmentAlert {
  id: string;
  sap: string;
  name: string;
  location: string;
  category: string;
  acopioStock: number;
  acopioBoxes: number;
  acopioWholeBoxes: number;
  unitsPerBox: number;
  severity: ReplenishmentSeverity;
  acopioSeverity: AcopioAlertSeverity | null;
  darkStoreBreak: boolean;
  darkStoreStock: number | null;
  darkStoreTransit: number | null;
  darkStoreUom: string;
  snapshotDate: string;
  sourceStatus: ReplenishmentSourceStatus;
  actionLabel: string;
}

export interface ReplenishmentLocationSummary {
  location: string;
  total: number;
  critical: number;
  replenishment: number;
  darkStoreBreak: number;
}
