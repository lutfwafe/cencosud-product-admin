import { Injectable } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import {
  DarkStoreStockBatch,
  DarkStoreStockImportSummary,
  DarkStoreStockItem,
  DarkStoreStockParseIssue,
  DarkStoreStockParseResult
} from 'src/app/models/darkstore-stock.model';
import { Product } from 'src/app/models/product.model';
import { GOOGLE_SHEETS_HTTP_OPTIONS, GOOGLE_SHEETS_WEB_APP_URL } from './google-sheets.config';

@Injectable({ providedIn: 'root' })
export class GoogleSheetsDarkStoreStockService {
  private readonly LATEST_CACHE_KEY = 'darkstore_stock_latest_v2';
  private readonly HISTORY_CACHE_KEY = 'darkstore_stock_history_v2';
  private readonly CACHE_MAX_AGE_MS = 12 * 60 * 60 * 1000;
  private readonly REFRESH_AFTER_MS = 5 * 60 * 1000;
  private readonly latestSubject = new BehaviorSubject<DarkStoreStockBatch | null>(null);
  private readonly importsSubject = new BehaviorSubject<DarkStoreStockImportSummary[]>([]);
  private latestLoadingPromise: Promise<DarkStoreStockBatch | null> | null = null;
  private historyLoadingPromise: Promise<DarkStoreStockImportSummary[]> | null = null;
  private latestLoadedAt = 0;
  private historyLoadedAt = 0;
  private hasLoadedLatest = false;

  readonly latest$ = this.latestSubject.asObservable();
  readonly imports$ = this.importsSubject.asObservable();

  constructor() {
    this.restoreLocalCache();
  }

  getCurrentBatch(): DarkStoreStockBatch | null {
    return this.latestSubject.getValue();
  }

  loadLatest(forceRefresh = false): Promise<DarkStoreStockBatch | null> {
    const currentBatch = this.getCurrentBatch();
    if (!forceRefresh && this.hasLoadedLatest) {
      if (Date.now() - this.latestLoadedAt > this.REFRESH_AFTER_MS) {
        this.refreshLatestInBackground();
      }
      return Promise.resolve(currentBatch);
    }
    if (this.latestLoadingPromise) return this.latestLoadingPromise;

    this.latestLoadingPromise = this.fetchLatest().finally(() => {
      this.latestLoadingPromise = null;
    });
    return this.latestLoadingPromise;
  }

  async loadHistory(limit = 20, forceRefresh = false): Promise<DarkStoreStockImportSummary[]> {
    const normalizedLimit = Math.max(1, Math.min(Math.trunc(Number(limit)) || 20, 100));
    const currentImports = this.importsSubject.getValue();
    if (!forceRefresh && currentImports.length > 0 && Date.now() - this.historyLoadedAt <= this.REFRESH_AFTER_MS) {
      return currentImports.slice(0, normalizedLimit);
    }
    if (this.historyLoadingPromise) return this.historyLoadingPromise;

    this.historyLoadingPromise = this.fetchHistory(normalizedLimit).finally(() => {
      this.historyLoadingPromise = null;
    });
    return this.historyLoadingPromise;
  }

  private async fetchHistory(normalizedLimit: number): Promise<DarkStoreStockImportSummary[]> {
    const { CapacitorHttp } = await import('@capacitor/core');
    const response = await CapacitorHttp.get({
      url: `${GOOGLE_SHEETS_WEB_APP_URL}?action=getDarkstoreStockHistory&limit=${normalizedLimit}`,
      ...GOOGLE_SHEETS_HTTP_OPTIONS
    });
    this.assertSuccessfulResponse(response, 'historial de stock DarkStore');

    const responseData = this.parseResponseData(response.data);
    const rawImports = Array.isArray(responseData?.imports) ? responseData.imports : null;
    if (!rawImports) {
      throw new Error('El Apps Script todavía no tiene habilitado el historial de Stock DarkStore.');
    }

    const imports = rawImports.map((item: any) => ({
      importId: String(item.importId || ''),
      importedAt: String(item.importedAt || ''),
      importedBy: String(item.importedBy || ''),
      snapshotDate: String(item.snapshotDate || ''),
      localCode: String(item.localCode || ''),
      localName: String(item.localName || ''),
      sourceFileName: String(item.sourceFileName || ''),
      itemCount: Number(item.itemCount || 0)
    }));
    this.historyLoadedAt = Date.now();
    this.importsSubject.next(imports);
    this.persistHistoryCache(imports);
    return imports;
  }

  parseReport(rawText: string, sourceFileName = 'reporte-pegado.txt'): DarkStoreStockParseResult {
    const lines = String(rawText || '').replace(/\r\n?/g, '\n').split('\n');
    const headerLineIndex = lines.findIndex(line => {
      const normalized = this.normalizeHeader(line);
      return normalized.includes('codsku') && normalized.includes('stocklu') && normalized.includes('descripcion');
    });

    const emptyResult: DarkStoreStockParseResult = {
      sourceFileName,
      snapshotDate: '',
      localCode: '',
      localName: '',
      items: [],
      issues: [],
      duplicateRows: 0,
      totalDataRows: 0
    };

    if (headerLineIndex < 0) {
      return {
        ...emptyResult,
        issues: [{ line: 0, message: 'No se encontró la cabecera Cód. SKU / Stock L.U. / Descripción.' }]
      };
    }

    const delimiter = lines[headerLineIndex].includes('|') ? 'pipe' :
      lines[headerLineIndex].includes('\t') ? 'tab' : 'spaces';
    const headers = this.splitReportLine(lines[headerLineIndex], delimiter);
    const column = (...aliases: string[]) => {
      const normalizedAliases = new Set(aliases.map(alias => this.normalizeHeader(alias)));
      return headers.findIndex(header => normalizedAliases.has(this.normalizeHeader(header)));
    };

    const indexes = {
      date: column('Fecha'),
      localCode: column('Cód. Loc.', 'Cod. Loc.', 'Codigo Local'),
      sap: column('Cód. SKU', 'Cod. SKU', 'Codigo SKU'),
      localName: column('Nombre Local'),
      description: column('Descripción', 'Descripcion'),
      section: column('Sección', 'Seccion'),
      stockFreeUse: column('Stock L.U.', 'Stock LU'),
      stockTransfer: column('Stock T.C.', 'Stock TC'),
      stockSpecial: column('Stock Espe', 'Stock Especial'),
      salesUomFactor: column('F. UME/S', 'Factor UME/S'),
      salesUom: column('UME/S'),
      orderUom: column('UM Pedido')
    };

    const missingColumns = [
      ['Fecha', indexes.date],
      ['Cód. Loc.', indexes.localCode],
      ['Cód. SKU', indexes.sap],
      ['Descripción', indexes.description],
      ['Stock L.U.', indexes.stockFreeUse],
      ['UME/S', indexes.salesUom]
    ].filter(([, index]) => Number(index) < 0).map(([name]) => String(name));
    if (missingColumns.length > 0) {
      return {
        ...emptyResult,
        issues: [{ line: headerLineIndex + 1, message: `Faltan columnas obligatorias: ${missingColumns.join(', ')}.` }]
      };
    }

    const issues: DarkStoreStockParseIssue[] = [];
    const itemsByKey = new Map<string, DarkStoreStockItem>();
    const dates = new Set<string>();
    const locales = new Set<string>();
    let duplicateRows = 0;
    let totalDataRows = 0;
    const minimumDataColumns = Math.max(
      indexes.date,
      indexes.localCode,
      indexes.sap,
      indexes.description,
      indexes.stockFreeUse,
      indexes.salesUom
    ) + 1;

    for (let lineIndex = headerLineIndex + 1; lineIndex < lines.length; lineIndex += 1) {
      const rawLine = lines[lineIndex];
      const trimmed = rawLine.trim();
      if (!trimmed || /^[-|\s]+$/.test(trimmed)) continue;
      if (this.normalizeHeader(trimmed).includes('codsku') && this.normalizeHeader(trimmed).includes('stocklu')) continue;
      if ((delimiter === 'pipe' && !rawLine.includes('|')) || (delimiter === 'tab' && !rawLine.includes('\t'))) continue;

      const values = this.splitReportLine(rawLine, delimiter);
      // Los reportes SAP repiten el título y los separadores en cada página.
      // Una fila real siempre llega, como mínimo, hasta UME/S.
      if (values.length < minimumDataColumns) continue;
      const rawDate = this.valueAt(values, indexes.date);
      const rawSap = this.valueAt(values, indexes.sap);
      if (!rawDate && !rawSap) continue;
      totalDataRows += 1;

      const snapshotDate = this.parseReportDate(rawDate);
      const sap = this.normalizeSap(rawSap);
      const localCode = this.normalizeLocalCode(this.valueAt(values, indexes.localCode));
      if (!snapshotDate || !sap || !localCode) {
        issues.push({
          line: lineIndex + 1,
          message: 'Fila descartada: fecha, local o SAP inválido.',
          value: trimmed.slice(0, 180)
        });
        continue;
      }

      const stockFreeUse = this.parseLocaleNumber(this.valueAt(values, indexes.stockFreeUse));
      if (stockFreeUse === null) {
        issues.push({
          line: lineIndex + 1,
          message: `Stock L.U. inválido para SAP ${sap}.`,
          value: this.valueAt(values, indexes.stockFreeUse)
        });
        continue;
      }

      dates.add(snapshotDate);
      locales.add(localCode);
      const salesUom = this.valueAt(values, indexes.salesUom).toUpperCase();
      const orderUom = this.valueAt(values, indexes.orderUom).toUpperCase();
      if (!salesUom && !orderUom) {
        issues.push({
          line: lineIndex + 1,
          message: `El SAP ${sap} no informa UME/S ni UM Pedido.`
        });
        continue;
      }
      const item: DarkStoreStockItem = {
        snapshotDate,
        localCode,
        localName: this.valueAt(values, indexes.localName),
        sap,
        description: this.valueAt(values, indexes.description) || `SAP ${sap}`,
        section: this.valueAt(values, indexes.section),
        stockFreeUse,
        stockTransfer: this.parseLocaleNumber(this.valueAt(values, indexes.stockTransfer)) ?? 0,
        stockSpecial: this.parseLocaleNumber(this.valueAt(values, indexes.stockSpecial)),
        salesUomFactor: this.parseLocaleNumber(this.valueAt(values, indexes.salesUomFactor)),
        salesUom,
        orderUom
      };

      const key = `${snapshotDate}|${localCode}|${sap}`;
      const previous = itemsByKey.get(key);
      if (previous) {
        duplicateRows += 1;
        if (JSON.stringify(previous) !== JSON.stringify(item)) {
          issues.push({
            line: lineIndex + 1,
            message: `El SAP ${sap} está repetido con valores diferentes.`
          });
        }
        continue;
      }
      itemsByKey.set(key, item);
    }

    if (dates.size > 1) issues.push({ line: 0, message: 'El archivo contiene más de una fecha de stock.' });
    if (locales.size > 1) issues.push({ line: 0, message: 'El archivo contiene más de un local.' });
    if (itemsByKey.size === 0 && issues.length === 0) {
      issues.push({ line: 0, message: 'No se encontraron filas de stock válidas.' });
    }

    const items = Array.from(itemsByKey.values());
    return {
      sourceFileName,
      snapshotDate: items[0]?.snapshotDate || '',
      localCode: items[0]?.localCode || '',
      localName: items.find(item => Boolean(item.localName))?.localName || '',
      items,
      issues,
      duplicateRows,
      totalDataRows
    };
  }

  async uploadSnapshot(
    preview: DarkStoreStockParseResult,
    importedBy: string
  ): Promise<DarkStoreStockBatch> {
    if (preview.items.length === 0 || preview.issues.length > 0) {
      throw new Error('Corrige los errores del reporte antes de guardar el stock DarkStore.');
    }

    const importId = this.createImportId(preview);
    const importedAt = new Date().toISOString();
    const payload = {
      action: 'upload_darkstore_stock',
      importId,
      importedAt,
      importedBy,
      snapshotDate: preview.snapshotDate,
      localCode: preview.localCode,
      localName: preview.localName,
      sourceFileName: preview.sourceFileName,
      items: preview.items
    };
    const { CapacitorHttp } = await import('@capacitor/core');
    let response = await CapacitorHttp.post({
      url: GOOGLE_SHEETS_WEB_APP_URL,
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      data: JSON.stringify(payload),
      ...GOOGLE_SHEETS_HTTP_OPTIONS
    });
    // Algunos navegadores pierden una redirección temporal de Apps Script al
    // enviar lotes grandes. La carga es idempotente, por lo que un reintento es seguro.
    if (response.status === 404) {
      response = await CapacitorHttp.post({
        url: `${GOOGLE_SHEETS_WEB_APP_URL}?retry=${Date.now()}`,
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        data: JSON.stringify(payload),
        ...GOOGLE_SHEETS_HTTP_OPTIONS
      });
    }
    this.assertSuccessfulResponse(response, 'carga de stock DarkStore');

    const responseData = this.parseResponseData(response.data);
    if (responseData?.success !== true || (!responseData?.importId && !responseData?.batch)) {
      throw new Error(responseData?.message || 'El Apps Script todavía no tiene habilitada la carga de Stock DarkStore.');
    }

    const uploadedBatch = this.normalizeBatch(responseData.batch || {
      ...payload,
      importedAt: responseData.importedAt || importedAt
    });
    // Si se reintenta una carga antigua, el lote idempotente devuelto no es
    // necesariamente el vigente. Se vuelve a consultar para no retroceder la UI.
    if (responseData.duplicate === true) {
      return (await this.fetchLatest()) || uploadedBatch;
    }
    this.hasLoadedLatest = true;
    this.latestLoadedAt = Date.now();
    this.latestSubject.next(uploadedBatch);
    this.persistLatestCache(uploadedBatch);
    return uploadedBatch;
  }

  enrichProducts(products: Product[], batch: DarkStoreStockBatch | null): Product[] {
    const bySap = new Map<string, DarkStoreStockItem>();
    (batch?.items || []).forEach(item => bySap.set(this.normalizeSap(item.sap), item));

    return products.map(product => {
      const darkStoreItem = bySap.get(this.normalizeSap(product.sap));
      return {
        ...product,
        darkStoreStock: darkStoreItem ? darkStoreItem.stockFreeUse : null,
        darkStoreStockTransfer: darkStoreItem ? darkStoreItem.stockTransfer : null,
        // Stock L.U. y Stock T.C. se cargan y consumen en unidades. La UME/S
        // original se conserva en el registro del reporte, pero no etiqueta el stock mostrado.
        darkStoreStockUom: darkStoreItem ? 'UNDS' : '',
        darkStoreStockDate: darkStoreItem?.snapshotDate || batch?.snapshotDate || '',
        darkStoreStockImportedAt: batch?.importedAt || ''
      };
    });
  }

  private async fetchLatest(): Promise<DarkStoreStockBatch | null> {
    const { CapacitorHttp } = await import('@capacitor/core');
    const response = await CapacitorHttp.get({
      url: `${GOOGLE_SHEETS_WEB_APP_URL}?action=getDarkstoreStock`,
      ...GOOGLE_SHEETS_HTTP_OPTIONS
    });
    this.assertSuccessfulResponse(response, 'stock DarkStore');

    const responseData = this.parseResponseData(response.data);
    if (responseData?.success === true && responseData?.batch === null) {
      this.hasLoadedLatest = true;
      this.latestLoadedAt = Date.now();
      this.latestSubject.next(null);
      this.persistLatestCache(null);
      return null;
    }
    if (responseData?.success !== true || !responseData?.batch) {
      throw new Error('El Apps Script todavía no tiene habilitada la lectura de Stock DarkStore.');
    }

    const batch = this.normalizeBatch(responseData.batch);
    if (!batch.importId || !batch.importedAt || !Array.isArray(batch.items)) {
      throw new Error('Google Sheets devolvió un bloque de Stock DarkStore inválido.');
    }
    this.hasLoadedLatest = true;
    this.latestLoadedAt = Date.now();
    this.latestSubject.next(batch);
    this.persistLatestCache(batch);
    return batch;
  }

  private refreshLatestInBackground(): void {
    if (this.latestLoadingPromise) return;
    this.latestLoadingPromise = this.fetchLatest()
      .catch(error => {
        console.warn('No se pudo actualizar Stock DarkStore en segundo plano', error);
        return this.getCurrentBatch();
      })
      .finally(() => {
        this.latestLoadingPromise = null;
      });
  }

  private restoreLocalCache(): void {
    try {
      const latestCache = JSON.parse(localStorage.getItem(this.LATEST_CACHE_KEY) || 'null');
      const latestSavedAt = Number(latestCache?.savedAt || 0);
      if (latestSavedAt > 0 && Date.now() - latestSavedAt <= this.CACHE_MAX_AGE_MS) {
        const batch = latestCache.batch ? this.normalizeBatch(latestCache.batch) : null;
        this.latestLoadedAt = latestSavedAt;
        this.hasLoadedLatest = true;
        this.latestSubject.next(batch);
      }

      const historyCache = JSON.parse(localStorage.getItem(this.HISTORY_CACHE_KEY) || 'null');
      const historySavedAt = Number(historyCache?.savedAt || 0);
      if (historySavedAt > 0 && Date.now() - historySavedAt <= this.CACHE_MAX_AGE_MS && Array.isArray(historyCache?.imports)) {
        this.historyLoadedAt = historySavedAt;
        this.importsSubject.next(historyCache.imports);
      }
    } catch (error) {
      console.warn('Se descartó la caché local de Stock DarkStore', error);
      localStorage.removeItem(this.LATEST_CACHE_KEY);
      localStorage.removeItem(this.HISTORY_CACHE_KEY);
    }
  }

  private persistLatestCache(batch: DarkStoreStockBatch | null): void {
    try {
      localStorage.setItem(this.LATEST_CACHE_KEY, JSON.stringify({
        savedAt: this.latestLoadedAt || Date.now(),
        batch
      }));
    } catch (error) {
      console.warn('No se pudo conservar Stock DarkStore localmente', error);
    }
  }

  private persistHistoryCache(imports: DarkStoreStockImportSummary[]): void {
    try {
      localStorage.setItem(this.HISTORY_CACHE_KEY, JSON.stringify({
        savedAt: this.historyLoadedAt || Date.now(),
        imports
      }));
    } catch (error) {
      console.warn('No se pudo conservar el historial DarkStore localmente', error);
    }
  }

  private normalizeBatch(value: any): DarkStoreStockBatch {
    const rawItems = Array.isArray(value?.items) ? value.items : [];
    const items = rawItems.map((item: any) => this.normalizeItem(item));
    const batch = {
      importId: String(value?.importId || items[0]?.importId || '').trim(),
      importedAt: String(value?.importedAt || items[0]?.importedAt || '').trim(),
      importedBy: String(value?.importedBy || ''),
      snapshotDate: String(value?.snapshotDate || items[0]?.snapshotDate || ''),
      localCode: this.normalizeLocalCode(value?.localCode || items[0]?.localCode || ''),
      localName: String(value?.localName || items[0]?.localName || ''),
      sourceFileName: String(value?.sourceFileName || ''),
      items
    };
    const importedAtTimestamp = Date.parse(batch.importedAt);
    if (!batch.importId || !Number.isFinite(importedAtTimestamp) || !this.isIsoDate(batch.snapshotDate) ||
      !batch.localCode || batch.items.length === 0) {
      throw new Error('Google Sheets devolvió un bloque de Stock DarkStore inválido.');
    }
    if (batch.items.some(item =>
      item.snapshotDate !== batch.snapshotDate || item.localCode !== batch.localCode
    )) {
      throw new Error('Google Sheets devolvió filas mezcladas de otra fecha o local.');
    }
    return batch;
  }

  private normalizeItem(value: any): DarkStoreStockItem {
    const sap = this.normalizeSap(value?.sap);
    const stockFreeUse = this.toFiniteNumber(value?.stockFreeUse);
    const snapshotDate = String(value?.snapshotDate || '').trim();
    const localCode = this.normalizeLocalCode(value?.localCode);
    const salesUom = String(value?.salesUom || '').trim().toUpperCase();
    const orderUom = String(value?.orderUom || '').trim().toUpperCase();
    if (!sap || stockFreeUse === null || !this.isIsoDate(snapshotDate) || !localCode || (!salesUom && !orderUom)) {
      throw new Error('Google Sheets devolvió una fila de Stock DarkStore inválida.');
    }
    return {
      snapshotDate,
      localCode,
      localName: String(value?.localName || ''),
      sap,
      description: String(value?.description || ''),
      section: String(value?.section || ''),
      stockFreeUse,
      stockTransfer: this.toFiniteNumber(value?.stockTransfer) ?? 0,
      stockSpecial: this.toFiniteNumber(value?.stockSpecial),
      salesUomFactor: this.toFiniteNumber(value?.salesUomFactor),
      salesUom,
      orderUom,
      importId: String(value?.importId || ''),
      importedAt: String(value?.importedAt || '')
    };
  }

  private createImportId(preview: DarkStoreStockParseResult): string {
    const signature = preview.items
      .map(item => [
        item.snapshotDate,
        item.localCode,
        item.localName,
        item.sap,
        item.description,
        item.section,
        item.stockFreeUse,
        item.stockTransfer,
        item.stockSpecial ?? '',
        item.salesUomFactor ?? '',
        item.salesUom,
        item.orderUom
      ].join('\u001f'))
      .sort()
      .join('\u001e');
    const hashA = this.hashSignature(signature, 2166136261);
    const hashB = this.hashSignature(signature, 3335557771);
    const localCode = this.normalizeLocalCode(preview.localCode).replace(/[^A-Z0-9_-]/g, '');
    return `${localCode}-${preview.snapshotDate}-${preview.items.length}-${hashA}${hashB}`;
  }

  private hashSignature(signature: string, seed: number): string {
    let hash = seed;
    for (let index = 0; index < signature.length; index += 1) {
      hash ^= signature.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
  }

  private splitReportLine(line: string, delimiter: 'pipe' | 'tab' | 'spaces'): string[] {
    let values = delimiter === 'pipe'
      ? line.split('|')
      : delimiter === 'tab'
        ? line.split('\t')
        : line.trim().split(/\s{2,}/);
    if (delimiter === 'pipe') {
      if (values[0]?.trim() === '') values = values.slice(1);
      if (values[values.length - 1]?.trim() === '') values = values.slice(0, -1);
    }
    return values.map(value => value.trim());
  }

  private valueAt(values: string[], index: number): string {
    return index >= 0 ? String(values[index] || '').trim() : '';
  }

  private normalizeHeader(value: unknown): string {
    return String(value ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9]/g, '')
      .toLowerCase();
  }

  private normalizeSap(value: unknown): string {
    return String(value ?? '').trim().toUpperCase().replace(/\.0+$/, '').replace(/^0+(?=\d)/, '');
  }

  private normalizeLocalCode(value: unknown): string {
    return String(value ?? '').trim().toUpperCase().replace(/\s+/g, '');
  }

  private parseReportDate(value: string): string {
    const rawValue = String(value || '').trim();
    const isoMatch = rawValue.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (isoMatch) return this.isValidDateParts(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3])) ? rawValue : '';
    const match = rawValue.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
    if (!match) return '';
    const day = Number(match[1]);
    const month = Number(match[2]);
    const year = Number(match[3]);
    if (!this.isValidDateParts(year, month, day)) return '';
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  private isIsoDate(value: string): boolean {
    return this.parseReportDate(value) === value;
  }

  private isValidDateParts(year: number, month: number, day: number): boolean {
    const date = new Date(year, month - 1, day);
    return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
  }

  private parseLocaleNumber(value: string): number | null {
    const raw = String(value || '').replace(/\s/g, '').trim();
    if (!raw) return null;
    const normalized = raw.includes(',')
      ? raw.replace(/\./g, '').replace(',', '.')
      : /^-?\d{1,3}(\.\d{3})+$/.test(raw)
        ? raw.replace(/\./g, '')
        : raw;
    const numberValue = Number(normalized);
    return Number.isFinite(numberValue) ? numberValue : null;
  }

  private parseResponseData(data: any): any {
    if (typeof data !== 'string') return data;
    const trimmed = data.trim();
    if (!trimmed) return null;
    try {
      return JSON.parse(trimmed);
    } catch {
      return data;
    }
  }

  private toFiniteNumber(value: unknown): number | null {
    if (value === '' || value === null || value === undefined) return null;
    const numberValue = Number(value);
    return Number.isFinite(numberValue) ? numberValue : null;
  }

  private assertSuccessfulResponse(response: { status: number }, operation: string): void {
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`No se pudo completar ${operation} en Google Sheets (HTTP ${response.status}).`);
    }
  }
}
