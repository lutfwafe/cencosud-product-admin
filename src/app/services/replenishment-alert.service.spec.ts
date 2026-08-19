import { DarkStoreStockBatch } from 'src/app/models/darkstore-stock.model';
import { Product } from 'src/app/models/product.model';
import { ReplenishmentAlertService } from './replenishment-alert.service';

describe('ReplenishmentAlertService', () => {
  let service: ReplenishmentAlertService;

  beforeEach(() => {
    service = new ReplenishmentAlertService();
  });

  it('calcula la criticidad en cajas usando unidades por caja', () => {
    const products: Product[] = [
      product('A', 48, 16, '14C'),
      product('B', 64, 16, '14B'),
      product('C', 63, 16, '14A'),
      product('D', 144, 16, '13A')
    ];

    const alerts = service.buildAlerts(products, null);

    expect(alerts.map(alert => alert.sap)).toEqual(['A', 'C', 'B']);
    expect(alerts[0].acopioBoxes).toBe(3);
    expect(alerts[0].severity).toBe('critical');
    expect(alerts[0].acopioSeverity).toBe('critical');
    expect(alerts[1].acopioWholeBoxes).toBe(3);
    expect(alerts[1].severity).toBe('critical');
    expect(alerts[2].acopioBoxes).toBe(4);
    expect(alerts[2].severity).toBe('replenishment');
  });

  it('excluye productos sin una ubicación asignada', () => {
    const products: Product[] = [
      product('A', 1, 12, ''),
      product('B', 1, 12, 'Sin ubicación'),
      product('C', 1, 12, 'Pendiente'),
      product('D', 1, 12, '5C')
    ];

    expect(service.buildAlerts(products, null).map(alert => alert.sap)).toEqual(['D']);
  });

  it('cruza Stock L.U. y Stock T.C. por SAP sin sumarlos al acopio', () => {
    const batch: DarkStoreStockBatch = {
      importId: 'cut-1',
      importedAt: '2026-08-18T10:00:00-04:00',
      importedBy: 'Admin',
      snapshotDate: '2026-08-18',
      localCode: 'J403',
      localName: 'Dark Store Maipú',
      sourceFileName: 'stock.txt',
      items: [{
        snapshotDate: '2026-08-18',
        localCode: 'J403',
        localName: 'Dark Store Maipú',
        sap: '000123.0',
        description: 'Producto prueba',
        section: '11',
        stockFreeUse: 25,
        stockTransfer: 8,
        stockSpecial: null,
        salesUomFactor: null,
        salesUom: 'CS',
        orderUom: 'CS'
      }]
    };

    const [alert] = service.buildAlerts([product('123', 24, 12, '7A')], batch);

    expect(alert.acopioBoxes).toBe(2);
    expect(alert.darkStoreStock).toBe(25);
    expect(alert.darkStoreTransit).toBe(8);
    expect(alert.sourceStatus).toBe('available');
    expect(alert.darkStoreUom).toBe('UNDS');
    expect(alert.darkStoreBreak).toBeTrue();
  });

  it('incluye como quiebre DarkStore un producto ubicado con 50 unidades o menos', () => {
    const batch: DarkStoreStockBatch = {
      importId: 'cut-2', importedAt: '2026-08-18T10:00:00-04:00', importedBy: 'Admin',
      snapshotDate: '2026-08-18', localCode: 'J403', localName: 'Dark Store Maipú', sourceFileName: 'stock.txt',
      items: [{
        snapshotDate: '2026-08-18', localCode: 'J403', localName: 'Dark Store Maipú', sap: '900',
        description: 'Producto 900', section: '11', stockFreeUse: 50, stockTransfer: 4,
        stockSpecial: null, salesUomFactor: null, salesUom: 'CS', orderUom: 'CS'
      }]
    };

    const [alert] = service.buildAlerts([product('900', 180, 12, '9A')], batch);

    expect(alert.severity).toBe('darkstore-break');
    expect(alert.acopioSeverity).toBeNull();
    expect(alert.darkStoreBreak).toBeTrue();
    expect(alert.darkStoreStock).toBe(50);
  });

  function product(sap: string, stock: number, unitsPerBox: number, location: string): Product {
    return {
      id: sap,
      sap,
      name: `Producto ${sap}`,
      ean: '',
      location,
      stock,
      unitsPerBox,
      category: 'seco'
    };
  }
});
