export interface DarkStoreStockItem {
  snapshotDate: string;
  localCode: string;
  localName: string;
  sap: string;
  description: string;
  section: string;
  stockFreeUse: number;
  stockTransfer: number;
  stockSpecial: number | null;
  salesUomFactor: number | null;
  salesUom: string;
  orderUom: string;
  importId?: string;
  importedAt?: string;
}

export interface DarkStoreStockBatch {
  importId: string;
  importedAt: string;
  importedBy: string;
  snapshotDate: string;
  localCode: string;
  localName: string;
  sourceFileName: string;
  items: DarkStoreStockItem[];
}

export interface DarkStoreStockImportSummary {
  importId: string;
  importedAt: string;
  importedBy: string;
  snapshotDate: string;
  localCode: string;
  localName: string;
  sourceFileName: string;
  itemCount: number;
}

export interface DarkStoreStockParseIssue {
  line: number;
  message: string;
  value?: string;
}

export interface DarkStoreStockParseResult {
  sourceFileName: string;
  snapshotDate: string;
  localCode: string;
  localName: string;
  items: DarkStoreStockItem[];
  issues: DarkStoreStockParseIssue[];
  duplicateRows: number;
  totalDataRows: number;
}
