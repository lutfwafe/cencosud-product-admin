import { GoogleSheetsDarkStoreStockService } from './google-sheets-darkstore-stock.service';

describe('GoogleSheetsDarkStoreStockService', () => {
  let service: GoogleSheetsDarkStoreStockService;

  const header = '|Fecha|Cód. Loc.|Cód. SKU|Nombre Local|Descripción|Sección|Stock L.U.|Stock T.C.|Stock Espe|F. UME/S|UME/S|UM Pedido|';
  const validRow = '|18.08.2026|J403|265008|Dark Store Maipú|CAFE COPACABANA MOLIDO 250 G|07|314|0||20|CS|CS|';

  beforeEach(() => {
    service = new GoogleSheetsDarkStoreStockService();
  });

  it('parses a pipe-delimited SAP report after its title and separators', () => {
    const report = [
      '18.08.2026                 Salida dinámica de lista                 1',
      '---------------------------------------------------------------------',
      header,
      '---------------------------------------------------------------------',
      validRow
    ].join('\n');

    const result = service.parseReport(report, 'stock-darkstore.txt');

    expect(result.issues).toEqual([]);
    expect(result.totalDataRows).toBe(1);
    expect(result.snapshotDate).toBe('2026-08-18');
    expect(result.localCode).toBe('J403');
    expect(result.items.length).toBe(1);
    expect(result.items[0].sap).toBe('265008');
    expect(result.items[0].stockFreeUse).toBe(314);
    expect(result.items[0].salesUom).toBe('CS');
  });

  it('collapses an exact duplicate without creating a second SKU', () => {
    const report = [header, validRow, validRow].join('\n');

    const result = service.parseReport(report);

    expect(result.issues).toEqual([]);
    expect(result.totalDataRows).toBe(2);
    expect(result.duplicateRows).toBe(1);
    expect(result.items.length).toBe(1);
  });

  it('rejects an impossible stock date', () => {
    const invalidDateRow = validRow.replace('18.08.2026', '31.02.2026');

    const result = service.parseReport([header, invalidDateRow].join('\n'));

    expect(result.items.length).toBe(0);
    expect(result.issues.some(issue => issue.message.includes('fecha, local o SAP inválido'))).toBeTrue();
  });

});
