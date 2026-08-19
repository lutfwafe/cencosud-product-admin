// ===================================================
// MOTOR CENTRAL DE CUBICAJE Y TRANSACCIONES - DRIVE WMS
// ===================================================

const SHEET_ID = '18KEoPKME0SPeXtbWDBvQnHhwjAKK7JTlnF97sKJo0Wk';

const WMS_CACHE_KEYS = {
  SLOTS: 'wms_slots_v2',
  INVENTORY: 'wms_inventory_v3',
  LOCALES: 'wms_locales_v2',
  ORDERS: 'wms_orders_v3',
  MOVEMENTS: 'wms_movements_v2'
};

function getCachedJsonOutput_(key) {
  try {
    var cached = CacheService.getScriptCache().get(key);
    return cached
      ? ContentService.createTextOutput(cached).setMimeType(ContentService.MimeType.JSON)
      : null;
  } catch (error) {
    return null;
  }
}

function createCachedJsonOutput_(key, value, seconds) {
  var json = JSON.stringify(value);
  try {
    if (json.length < 80000) CacheService.getScriptCache().put(key, json, seconds);
  } catch (error) {
  }
  return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
}

function clearWmsCaches_(keys) {
  try {
    CacheService.getScriptCache().removeAll(keys || []);
  } catch (error) {
  }
}

function doGet(e) {
  // Stock DarkStore: debe ejecutarse antes de la respuesta genérica.
  var darkstoreResponse = tryHandleDarkstoreStockGet_(e);
  if (darkstoreResponse) return darkstoreResponse;

  var action = e ? e.parameter.action : null;
  if (action === 'getCapabilities') {
    return ContentService.createTextOutput(JSON.stringify({
      success: true,
      features: { deleteProduct: true }
    })).setMimeType(ContentService.MimeType.JSON);
  }
  var cacheKey = action === 'getSlots' ? WMS_CACHE_KEYS.SLOTS
    : action === 'getInventory' ? WMS_CACHE_KEYS.INVENTORY
      : action === 'getLocales' ? WMS_CACHE_KEYS.LOCALES
        : action === 'getOrders' ? WMS_CACHE_KEYS.ORDERS
          : WMS_CACHE_KEYS.MOVEMENTS;
  var cachedResponse = getCachedJsonOutput_(cacheKey);
  if (cachedResponse) return cachedResponse;

  var ss = SpreadsheetApp.openById(SHEET_ID);

  // ACCIÓN 1: EXTRAER SLOTS/RACKS
  if (action === 'getSlots') {
    var slotSheet = ss.getSheetByName('slots');
    var slotData = slotSheet ? slotSheet.getDataRange().getValues() : [];
    var slotsResult = [];

    for (var i = 1; i < slotData.length; i++) {
      if (slotData[i][0]) {
        slotsResult.push({
          location: String(slotData[i][0]).trim().toUpperCase()
        });
      }
    }
    return createCachedJsonOutput_(WMS_CACHE_KEYS.SLOTS, slotsResult, 21600);
  }

  // ACCIÓN 2: EXTRAER INVENTARIO
  if (action === 'getInventory') {
    var prodSheet = ss.getSheetByName('products');
    var prodData = prodSheet ? prodSheet.getDataRange().getValues() : [];

    var inventoryResult = [];
    for (var j = 1; j < prodData.length; j++) {
      var stock = Number(prodData[j][5]);
      var category = String(prodData[j][10] || 'seco').trim().toLowerCase();

      inventoryResult.push({
        id: String(prodData[j][0]),
        sap: String(prodData[j][0]),
        name: String(prodData[j][1]),
        ean: String(prodData[j][2]).trim(),
        dun14: String(prodData[j][3]).trim(),
        location: String(prodData[j][4]).trim(),
        stock: stock,
        category: category,
        unitsPerBox: Number(prodData[j][11]) || 0
      });
    }

    return createCachedJsonOutput_(WMS_CACHE_KEYS.INVENTORY, inventoryResult, 30);
  }

  // ACCIÓN 3: EXTRAER LOCALES
  if (action === 'getLocales') {
    var localSheet = ss.getSheetByName('locales');
    if (!localSheet) {
      return ContentService.createTextOutput(JSON.stringify([]))
        .setMimeType(ContentService.MimeType.JSON);
    }

    var localData = localSheet.getDataRange().getValues();
    var localesResult = [];

    for (var l = 1; l < localData.length; l++) {
      var centroStr = String(localData[l][0] || '').trim();
      var nombreStr = String(localData[l][1] || '').trim();
      if (centroStr && nombreStr) {
        localesResult.push({
          centro: centroStr,
          nombre: nombreStr
        });
      }
    }
    return createCachedJsonOutput_(WMS_CACHE_KEYS.LOCALES, localesResult, 21600);
  }

  // ACCIÓN 4: EXTRAER PEDIDOS
  if (action === 'getOrders') {
    var orderSheet = ss.getSheetByName('Pedidos');
    if (!orderSheet) {
      return ContentService.createTextOutput(JSON.stringify([]))
        .setMimeType(ContentService.MimeType.JSON);
    }

    var ordersLocalSheet = ss.getSheetByName('locales');
    var localesMap = {};
    if (ordersLocalSheet) {
      var ordersLocalData = ordersLocalSheet.getDataRange().getValues();
      for (var localIndex = 1; localIndex < ordersLocalData.length; localIndex++) {
        var key = String(ordersLocalData[localIndex][0] || '').trim().toUpperCase();
        var val = String(ordersLocalData[localIndex][1] || '').trim();
        if (key) localesMap[key] = val;
      }
    }

    var orderData = orderSheet.getDataRange().getValues();
    if (orderData.length <= 1) {
      return ContentService.createTextOutput(JSON.stringify([]))
        .setMimeType(ContentService.MimeType.JSON);
    }

    var ordersResult = [];
    for (var o = 1; o < orderData.length; o++) {
      if (orderData[o][0]) {
        var ceCode = String(orderData[o][1] || '').trim();
        var provCode = String(orderData[o][3] || '').trim();
        var nombreLocal = localesMap[ceCode.toUpperCase()]
          || localesMap[provCode.toUpperCase()]
          || ('Local ' + ceCode);

        ordersResult.push({
          rowIndex: o + 1,
          docCompra: String(orderData[o][0]),
          ce: ceCode,
          pos: String(orderData[o][2]),
          proveedor: provCode,
          articulo: String(orderData[o][4]),
          textoBreve: String(orderData[o][5]),
          ump: String(orderData[o][6]),
          ctdReparto: Number(orderData[o][7]) || 0,
          ctdEntr: Number(orderData[o][8]) || 0,
          salida: Number(orderData[o][9]) || 0,
          ctdEM: Number(orderData[o][10]) || 0,
          fePedido: String(orderData[o][11]),
          feEntrega: String(orderData[o][12]),
          fechaCarga: String(orderData[o][13] || ''),
          roll: String(orderData[o][14] || '').trim(),
          nombreLocal: nombreLocal
        });
      }
    }
    return createCachedJsonOutput_(WMS_CACHE_KEYS.ORDERS, ordersResult, 10);
  }

  // MOVIMIENTOS HISTÓRICOS
  var movSheet = ss.getSheetByName('Movimientos');
  var movementLimit = Math.max(1, Math.min(Number(e && e.parameter.limit) || 2000, 5000));
  var movementLastRow = movSheet ? movSheet.getLastRow() : 0;
  var movementStartRow = Math.max(2, movementLastRow - movementLimit + 1);
  var movementRowCount = movementLastRow >= 2 ? movementLastRow - movementStartRow + 1 : 0;
  var movData = movementRowCount > 0
    ? movSheet.getRange(movementStartRow, 1, movementRowCount, Math.max(10, movSheet.getLastColumn())).getValues()
    : [];
  var movements = [];

  for (var k = 0; k < movData.length; k++) {
    var sheetType = String(movData[k][2]).trim();
    var normalizedType = 'outbound';

    if (sheetType.indexOf('Recepción') !== -1) normalizedType = 'inbound';
    else if (sheetType.indexOf('Ajuste (+)') !== -1) normalizedType = 'ajuste_positivo';
    else if (sheetType.indexOf('Ajuste (-)') !== -1) normalizedType = 'ajuste_negativo';

    movements.push({
      date: Number(movData[k][0]),
      type: normalizedType,
      productName: String(movData[k][3]),
      sap: String(movData[k][4]),
      ean: String(movData[k][5]),
      amount: Number(movData[k][6]),
      newStock: Number(movData[k][7]),
      userName: String(movData[k][8]),
      dun14: String(movData[k][9])
    });
  }

  return createCachedJsonOutput_(WMS_CACHE_KEYS.MOVEMENTS, movements, 15);
}

function doPost(e) {
  try {
    var data = JSON.parse(e.postData.contents);

    // Stock DarkStore: debe ejecutarse antes del movimiento genérico.
    var darkstoreResponse = tryHandleDarkstoreStockPost_(data);
    if (darkstoreResponse) return darkstoreResponse;

    var ss = SpreadsheetApp.openById(SHEET_ID);

    // ELIMINAR PRODUCTO DEL INVENTARIO AUTORITATIVO DE GOOGLE SHEETS
    if (data.action === 'delete_product') {
      var deletedProductRows = deleteProductRows_(ss, data.sap);
      clearWmsCaches_([WMS_CACHE_KEYS.INVENTORY]);
      return ContentService.createTextOutput(JSON.stringify({
        success: true,
        status: 'success',
        origin: 'product_delete',
        sap: normalizeProductSap_(data.sap),
        deletedRows: deletedProductRows
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // CASO 1: CARGA MASIVA DE PEDIDOS
    if (data.action === 'upload_orders') {
      var orderSheet = ss.getSheetByName('Pedidos');
      if (!orderSheet) {
        orderSheet = ss.insertSheet('Pedidos');
        orderSheet.appendRow([
          'Doc.compras', 'Ce', 'Pos', 'Proveedor', 'Artículo',
          'Texto breve', 'UMP', 'CtdReparto', 'Ctd.entr', 'Salida',
          'Ctd.EM', 'Fe.pedido', 'Fe.entrega', 'FechaCarga', 'Roll'
        ]);
      }

      if (data.clearPrevious) {
        var lastRow = orderSheet.getLastRow();
        if (lastRow > 1) {
          orderSheet.getRange(2, 1, lastRow - 1, orderSheet.getLastColumn()).clearContent();
        }
      }

      var rows = data.orders.map(function(item) {
        return [
          item.docCompra, item.ce, item.pos, item.proveedor, item.articulo,
          item.textoBreve, item.ump, item.ctdReparto, item.ctdEntr, item.salida,
          item.ctdEM, item.fePedido, item.feEntrega, new Date(), item.roll || ''
        ];
      });

      if (rows.length > 0) {
        orderSheet.getRange(orderSheet.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
      }
      clearWmsCaches_([WMS_CACHE_KEYS.ORDERS]);

      return ContentService.createTextOutput(JSON.stringify({
        status: 'success',
        count: rows.length
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // CASO 2: ACTUALIZAR PICKING SIN DUPLICAR LÍNEAS
    if (data.action === 'pick_order_item') {
      var pickingOrderSheet = ss.getSheetByName('Pedidos');
      if (!pickingOrderSheet) throw new Error('Hoja Pedidos no encontrada');

      var targetRow = Number(data.rowIndex);
      var pickedQty = Number(data.pickedAmount);
      var rollName = String(data.rollName || '').trim();

      if (!Number.isInteger(targetRow) || targetRow < 2 || targetRow > pickingOrderSheet.getLastRow()) {
        throw new Error('La fila del pedido no es válida');
      }

      var rowValues = pickingOrderSheet.getRange(targetRow, 1, 1, 15).getValues()[0];
      var requestedQty = Number(rowValues[7]) || 0;

      if (!Number.isInteger(pickedQty) || pickedQty < 0 || pickedQty > requestedQty) {
        throw new Error('Cantidad inválida. Solicitado: ' + requestedQty + ', pickeado: ' + pickedQty);
      }
      if (pickedQty > 0 && !rollName) {
        throw new Error('Debes indicar el roll del producto');
      }

      // CtdReparto (columna H) nunca se modifica.
      // Ctd.entr (columna I) contiene el total acumulado pickeado.
      pickingOrderSheet.getRange(targetRow, 9).setValue(pickedQty);
      pickingOrderSheet.getRange(targetRow, 15).setValue(pickedQty > 0 ? rollName : '');
      clearWmsCaches_([WMS_CACHE_KEYS.ORDERS]);

      return ContentService.createTextOutput(JSON.stringify({
        success: true,
        status: 'success',
        picked: pickedQty,
        remaining: Math.max(0, requestedQty - pickedQty)
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // CASO 3: SINCRONIZACIÓN DE PRODUCTO
    if (data.action === 'sync_product') {
      var productUpdated = syncProductRow(
        ss,
        data.sap,
        data.name,
        data.ean,
        data.dun14,
        data.location,
        data.stock,
        data.category
      );
      clearWmsCaches_([WMS_CACHE_KEYS.INVENTORY]);
      return ContentService.createTextOutput(JSON.stringify({
        status: 'success',
        origin: 'admin_sync',
        updated: productUpdated
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // CASO 4: REGISTRO DE MOVIMIENTO
    var movSheet = ss.getSheetByName('Movimientos');
    if (!movSheet) throw new Error('Hoja Movimientos no encontrada');

    var tipoLegible = 'Picking (-)';
    if (data.type === 'inbound') tipoLegible = 'Recepción (+)';
    else if (data.type === 'ajuste_positivo') tipoLegible = 'Ajuste (+)';
    else if (data.type === 'ajuste_negativo') tipoLegible = 'Ajuste (-)';

    var fechaLegible = new Date(data.date).toLocaleString('es-CL', {
      timeZone: 'America/Santiago'
    });

    movSheet.appendRow([
      data.date,
      fechaLegible,
      tipoLegible,
      data.productName,
      data.sap,
      data.ean,
      data.amount,
      data.newStock,
      data.userName,
      data.dun14
    ]);

    var currentRackLocation = data.location || '-';
    var movementUpdated = syncProductRow(
      ss,
      data.sap,
      data.productName,
      data.ean,
      data.dun14,
      currentRackLocation,
      data.newStock,
      null
    );
    clearWmsCaches_([WMS_CACHE_KEYS.INVENTORY, WMS_CACHE_KEYS.MOVEMENTS]);

    return ContentService.createTextOutput(JSON.stringify({
      status: 'success',
      origin: 'logistic_movement',
      updated: movementUpdated
    })).setMimeType(ContentService.MimeType.JSON);
  } catch (error) {
    return ContentService.createTextOutput(JSON.stringify({
      success: false,
      status: 'error',
      message: error && error.message ? error.message : String(error)
    })).setMimeType(ContentService.MimeType.JSON);
  }
}

function syncProductRow(ss, sap, name, ean, dun14, location, stock, category) {
  var prodSheet = ss.getSheetByName('products');
  if (!prodSheet) return false;

  var prodData = prodSheet.getDataRange().getValues();
  var sapStr = String(sap).trim();
  var eanStr = String(ean).trim();
  var foundIndex = -1;

  for (var i = 1; i < prodData.length; i++) {
    var rowSap = String(prodData[i][0]).trim();
    var rowEan = String(prodData[i][2]).trim();

    if ((sapStr && rowSap === sapStr) || (eanStr && rowEan === eanStr)) {
      foundIndex = i + 1;
      break;
    }
  }

  if (foundIndex !== -1) {
    // Una sola escritura B:K en lugar de seis llamadas consecutivas a Sheets.
    var updatedValues = prodData[foundIndex - 1].slice(1, 11);
    updatedValues[0] = name;
    updatedValues[1] = "'" + eanStr;
    updatedValues[2] = "'" + String(dun14 || '-').trim();
    updatedValues[3] = location;
    updatedValues[4] = Number(stock);
    if (category) updatedValues[9] = String(category).toLowerCase().trim();
    prodSheet.getRange(foundIndex, 2, 1, 10).setValues([updatedValues]);
    return true;
  }

  prodSheet.appendRow([
    "'" + sapStr,
    name,
    "'" + eanStr,
    "'" + String(dun14 || '-').trim(),
    location,
    Number(stock),
    0,
    0,
    0,
    0,
    String(category || 'seco').toLowerCase().trim()
  ]);
  return true;
}

function deleteProductRows_(ss, sap) {
  var normalizedSap = normalizeProductSap_(sap);
  if (!normalizedSap) throw new Error('Debes indicar un SAP válido para eliminar el producto.');

  var productSheet = ss.getSheetByName('products');
  if (!productSheet) throw new Error('Hoja products no encontrada.');
  var lastRow = productSheet.getLastRow();
  if (lastRow < 2) throw new Error('La hoja products no contiene productos.');

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) throw new Error('El inventario está siendo actualizado. Intenta nuevamente.');
  try {
    var sapValues = productSheet.getRange(2, 1, lastRow - 1, 1).getDisplayValues();
    var rowsToDelete = [];
    for (var index = 0; index < sapValues.length; index += 1) {
      if (normalizeProductSap_(sapValues[index][0]) === normalizedSap) rowsToDelete.push(index + 2);
    }
    if (rowsToDelete.length === 0) throw new Error('El SAP ' + normalizedSap + ' no existe en la hoja products.');

    // Se elimina de abajo hacia arriba para que los números de fila no cambien.
    for (var rowIndex = rowsToDelete.length - 1; rowIndex >= 0; rowIndex -= 1) {
      productSheet.deleteRow(rowsToDelete[rowIndex]);
    }
    SpreadsheetApp.flush();
    return rowsToDelete.length;
  } finally {
    lock.releaseLock();
  }
}

function normalizeProductSap_(value) {
  return String(value === null || value === undefined ? '' : value)
    .trim()
    .toUpperCase()
    .replace(/\.0+$/, '')
    .replace(/^0+(?=\d)/, '');
}

// ===================================================
// MÓDULO DE STOCK DARKSTORE
// ===================================================

/**
 * Módulo de Stock DarkStore para el Apps Script que ya publica la aplicación.
 *
 * No reemplaza doGet/doPost: conecta tryHandleDarkstoreStockGet_ y
 * tryHandleDarkstoreStockPost_ desde los controladores existentes, siguiendo
 * las instrucciones de google-apps-script/README.md.
 */

var DARKSTORE_STOCK_SHEET_ = 'Stock DarkStore';
var DARKSTORE_STOCK_SPREADSHEET_ID_ = '18KEoPKME0SPeXtbWDBvQnHhwjAKK7JTlnF97sKJo0Wk';
var DARKSTORE_STOCK_MAX_ITEMS_ = 20000;
var DARKSTORE_STOCK_SCAN_CHUNK_ = 1000;
var DARKSTORE_STOCK_HEADERS_ = [
  'Fecha y hora de carga',
  'Fecha stock',
  'Código local',
  'Nombre local',
  'SAP',
  'Descripción',
  'Sección',
  'Stock L.U.',
  'Stock T.C.',
  'Stock especial',
  'Factor UME/S',
  'UME/S',
  'UM pedido',
  'ID carga',
  'Cargado por',
  'Archivo origen'
];

function tryHandleDarkstoreStockGet_(e) {
  var action = String((e && e.parameter && e.parameter.action) || '');
  if (action === 'getDarkstoreStock') {
    return jsonDarkstoreStock_({ success: true, batch: getLatestDarkstoreStockBatch_() });
  }
  if (action === 'getDarkstoreStockHistory') {
    var limit = Number((e && e.parameter && e.parameter.limit) || 20);
    return jsonDarkstoreStock_({ success: true, imports: getDarkstoreStockHistory_(limit) });
  }
  return null;
}

function tryHandleDarkstoreStockPost_(payload) {
  if (!payload || String(payload.action || '') !== 'upload_darkstore_stock') return null;
  return jsonDarkstoreStock_(saveDarkstoreStockBatch_(payload));
}

function saveDarkstoreStockBatch_(payload) {
  var importId = cleanDarkstoreText_(payload.importId);
  var snapshotDate = normalizeDarkstoreDate_(payload.snapshotDate);
  var localCode = cleanDarkstoreText_(payload.localCode).toUpperCase();
  var items = Array.isArray(payload.items) ? payload.items : [];
  if (!importId || !snapshotDate || !localCode || items.length === 0) {
    return { success: false, message: 'La carga no contiene ID, fecha, local o filas válidas.' };
  }
  if (importId.length > 120 || !/^[A-Z0-9_-]+$/i.test(importId) || !/^[A-Z0-9_-]+$/i.test(localCode)) {
    return { success: false, message: 'El ID de carga o el código de local no es válido.' };
  }
  if (items.length > DARKSTORE_STOCK_MAX_ITEMS_) {
    return { success: false, message: 'La carga supera el máximo de ' + DARKSTORE_STOCK_MAX_ITEMS_ + ' filas.' };
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    return { success: false, message: 'Hay otra carga en proceso. Intenta nuevamente.' };
  }

  try {
    var sheet = ensureDarkstoreStockSheet_();
    var existingBatch = getDarkstoreStockBatchById_(sheet, importId);
    if (existingBatch) {
      return {
        success: true,
        duplicate: true,
        importId: importId,
        importedAt: existingBatch.importedAt,
        batch: existingBatch,
        message: 'Esta misma carga ya estaba guardada y no se duplicó.'
      };
    }

    var importedAt = new Date();
    var importedBy = cleanDarkstoreText_(payload.importedBy) || 'Backoffice';
    var localName = cleanDarkstoreText_(payload.localName);
    var sourceFileName = cleanDarkstoreText_(payload.sourceFileName) || 'reporte-manual.txt';
    var rows = [];
    var seenSaps = {};

    items.forEach(function(item) {
      var sap = normalizeDarkstoreSap_(item.sap);
      var stockFreeUse = toDarkstoreNumber_(item.stockFreeUse, null);
      if (!sap || !/^[A-Z0-9]+$/.test(sap) || stockFreeUse === null) {
        throw new Error('Existe una fila sin SAP o Stock L.U. válido.');
      }
      if (seenSaps[sap]) throw new Error('El SAP ' + sap + ' está repetido en la carga.');
      seenSaps[sap] = true;
      var salesUom = cleanDarkstoreText_(item.salesUom).toUpperCase();
      var orderUom = cleanDarkstoreText_(item.orderUom).toUpperCase();
      if (!salesUom && !orderUom) throw new Error('El SAP ' + sap + ' no informa UME/S ni UM Pedido.');
      var stockTransfer = isBlankDarkstoreValue_(item.stockTransfer) ? 0 : toDarkstoreNumber_(item.stockTransfer, null);
      var stockSpecial = isBlankDarkstoreValue_(item.stockSpecial) ? '' : toDarkstoreNumber_(item.stockSpecial, null);
      var salesUomFactor = isBlankDarkstoreValue_(item.salesUomFactor) ? '' : toDarkstoreNumber_(item.salesUomFactor, null);
      if (stockTransfer === null || stockSpecial === null || salesUomFactor === null) {
        throw new Error('El SAP ' + sap + ' contiene una cantidad o factor no numérico.');
      }
      rows.push([
        importedAt,
        snapshotDate,
        localCode,
        cleanDarkstoreText_(item.localName) || localName,
        sap,
        cleanDarkstoreText_(item.description),
        cleanDarkstoreText_(item.section),
        stockFreeUse,
        stockTransfer,
        stockSpecial,
        salesUomFactor,
        salesUom,
        orderUom,
        importId,
        importedBy,
        sourceFileName
      ]);
    });

    var startRow = sheet.getLastRow() + 1;
    var range = sheet.getRange(startRow, 1, rows.length, DARKSTORE_STOCK_HEADERS_.length);
    // Los formatos se aplican antes de escribir para conservar SAP, fechas ISO
    // y códigos como texto. Las cantidades permanecen numéricas.
    sheet.getRange(startRow, 2, rows.length, 6).setNumberFormat('@');
    sheet.getRange(startRow, 12, rows.length, 5).setNumberFormat('@');
    sheet.getRange(startRow, 8, rows.length, 4).setNumberFormat('0.########');
    range.setValues(rows);
    sheet.getRange(startRow, 1, rows.length, 1).setNumberFormat('dd/MM/yyyy HH:mm:ss');
    SpreadsheetApp.flush();

    var batch = buildDarkstoreStockBatch_(rows.map(function(row) {
      return darkstoreStockRowToObject_(row);
    }));
    return {
      success: true,
      duplicate: false,
      importId: importId,
      importedAt: importedAt.toISOString(),
      savedRows: rows.length,
      batch: batch
    };
  } catch (error) {
    return { success: false, message: error && error.message ? error.message : String(error) };
  } finally {
    lock.releaseLock();
  }
}

function getLatestDarkstoreStockBatch_() {
  var sheet = ensureDarkstoreStockSheet_();
  var latestRange = findLatestDarkstoreImportRange_(sheet);
  if (!latestRange) return null;
  var rows = sheet
    .getRange(latestRange.startRow, 1, latestRange.endRow - latestRange.startRow + 1, DARKSTORE_STOCK_HEADERS_.length)
    .getValues()
    .map(darkstoreStockRowToObject_)
    .filter(function(row) { return row.importId === latestRange.importId; });
  return buildDarkstoreStockBatch_(rows);
}

function getDarkstoreStockHistory_(limit) {
  var sheet = ensureDarkstoreStockSheet_();
  var normalizedLimit = Math.max(1, Math.min(Math.floor(Number(limit) || 20), 100));
  var importsById = {};
  var importOrder = [];
  var cursor = sheet.getLastRow();
  var finished = false;

  while (cursor >= 2 && !finished) {
    var startRow = Math.max(2, cursor - DARKSTORE_STOCK_SCAN_CHUNK_ + 1);
    var rowCount = cursor - startRow + 1;
    var identityRows = sheet.getRange(startRow, 1, rowCount, 4).getValues();
    var auditRows = sheet.getRange(startRow, 14, rowCount, 3).getValues();
    for (var index = rowCount - 1; index >= 0; index -= 1) {
      var importId = cleanDarkstoreText_(auditRows[index][0]);
      if (!importId) continue;
      if (!importsById[importId]) {
        if (importOrder.length >= normalizedLimit) {
          finished = true;
          break;
        }
        var importedAt = identityRows[index][0] instanceof Date
          ? identityRows[index][0].toISOString()
          : cleanDarkstoreText_(identityRows[index][0]);
        importsById[importId] = {
          importId: importId,
          importedAt: importedAt,
          importedBy: cleanDarkstoreText_(auditRows[index][1]),
          snapshotDate: cleanDarkstoreText_(identityRows[index][1]),
          localCode: cleanDarkstoreText_(identityRows[index][2]),
          localName: cleanDarkstoreText_(identityRows[index][3]),
          sourceFileName: cleanDarkstoreText_(auditRows[index][2]),
          itemCount: 0
        };
        importOrder.push(importId);
      }
      importsById[importId].itemCount += 1;
    }
    cursor = startRow - 1;
  }
  return importOrder.map(function(importId) { return importsById[importId]; });
}

function getDarkstoreStockBatchById_(sheet, importId) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return null;
  var matches = sheet.getRange(2, 14, lastRow - 1, 1)
    .createTextFinder(importId)
    .matchEntireCell(true)
    .findAll();
  if (matches.length === 0) return null;
  var matchingRowNumbers = matches.map(function(match) { return match.getRow(); });
  var firstRow = Math.min.apply(null, matchingRowNumbers);
  var lastMatchingRow = Math.max.apply(null, matchingRowNumbers);
  var matchingRows = sheet
    .getRange(firstRow, 1, lastMatchingRow - firstRow + 1, DARKSTORE_STOCK_HEADERS_.length)
    .getValues()
    .map(darkstoreStockRowToObject_)
    .filter(function(row) { return row.importId === importId; });
  return matchingRows.length > 0 ? buildDarkstoreStockBatch_(matchingRows) : null;
}

function ensureDarkstoreStockSheet_() {
  var spreadsheet = getDarkstoreStockSpreadsheet_();
  var sheet = spreadsheet.getSheetByName(DARKSTORE_STOCK_SHEET_);
  if (!sheet) sheet = spreadsheet.insertSheet(DARKSTORE_STOCK_SHEET_);

  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, DARKSTORE_STOCK_HEADERS_.length).setValues([DARKSTORE_STOCK_HEADERS_]);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, DARKSTORE_STOCK_HEADERS_.length)
      .setFontWeight('bold')
      .setBackground('#312e81')
      .setFontColor('#ffffff');
  } else {
    var existingHeaders = sheet.getRange(1, 1, 1, DARKSTORE_STOCK_HEADERS_.length).getDisplayValues()[0];
    for (var headerIndex = 0; headerIndex < DARKSTORE_STOCK_HEADERS_.length; headerIndex += 1) {
      if (cleanDarkstoreText_(existingHeaders[headerIndex]) !== DARKSTORE_STOCK_HEADERS_[headerIndex]) {
        throw new Error(
          'La hoja "' + DARKSTORE_STOCK_SHEET_ + '" tiene una cabecera incompatible en la columna ' +
          (headerIndex + 1) + '. No se escribió ninguna fila.'
        );
      }
    }
  }
  return sheet;
}

function getDarkstoreStockSpreadsheet_() {
  if (DARKSTORE_STOCK_SPREADSHEET_ID_) {
    return SpreadsheetApp.openById(DARKSTORE_STOCK_SPREADSHEET_ID_);
  }
  var spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet) throw new Error('No se configuró el ID del Google Sheets de DarkStore.');
  return spreadsheet;
}

function findLatestDarkstoreImportRange_(sheet) {
  var cursor = sheet.getLastRow();
  var importId = '';
  var startOfBatch = 0;
  var endOfBatch = 0;
  var finished = false;

  while (cursor >= 2 && !finished) {
    var startRow = Math.max(2, cursor - DARKSTORE_STOCK_SCAN_CHUNK_ + 1);
    var values = sheet.getRange(startRow, 14, cursor - startRow + 1, 1).getDisplayValues();
    for (var index = values.length - 1; index >= 0; index -= 1) {
      var rowNumber = startRow + index;
      var rowImportId = cleanDarkstoreText_(values[index][0]);
      if (!importId) {
        if (!rowImportId) continue;
        importId = rowImportId;
        startOfBatch = rowNumber;
        endOfBatch = rowNumber;
        continue;
      }
      if (rowImportId === importId) {
        startOfBatch = rowNumber;
      } else {
        finished = true;
        break;
      }
    }
    cursor = startRow - 1;
  }
  return importId ? { importId: importId, startRow: startOfBatch, endRow: endOfBatch } : null;
}

function darkstoreStockRowToObject_(row) {
  var importedAt = row[0] instanceof Date ? row[0].toISOString() : cleanDarkstoreText_(row[0]);
  return {
    importedAt: importedAt,
    snapshotDate: cleanDarkstoreText_(row[1]),
    localCode: cleanDarkstoreText_(row[2]),
    localName: cleanDarkstoreText_(row[3]),
    sap: normalizeDarkstoreSap_(row[4]),
    description: cleanDarkstoreText_(row[5]),
    section: cleanDarkstoreText_(row[6]),
    stockFreeUse: Number(row[7] || 0),
    stockTransfer: Number(row[8] || 0),
    stockSpecial: row[9] === '' ? null : Number(row[9]),
    salesUomFactor: row[10] === '' ? null : Number(row[10]),
    salesUom: cleanDarkstoreText_(row[11]),
    orderUom: cleanDarkstoreText_(row[12]),
    importId: cleanDarkstoreText_(row[13]),
    importedBy: cleanDarkstoreText_(row[14]),
    sourceFileName: cleanDarkstoreText_(row[15])
  };
}

function buildDarkstoreStockBatch_(rows) {
  if (!rows || rows.length === 0) return null;
  var first = rows[0];
  return {
    importId: first.importId,
    importedAt: first.importedAt,
    importedBy: first.importedBy,
    snapshotDate: first.snapshotDate,
    localCode: first.localCode,
    localName: first.localName,
    sourceFileName: first.sourceFileName,
    items: rows.map(function(row) {
      return {
        snapshotDate: row.snapshotDate,
        localCode: row.localCode,
        localName: row.localName,
        sap: row.sap,
        description: row.description,
        section: row.section,
        stockFreeUse: row.stockFreeUse,
        stockTransfer: row.stockTransfer,
        stockSpecial: row.stockSpecial,
        salesUomFactor: row.salesUomFactor,
        salesUom: row.salesUom,
        orderUom: row.orderUom,
        importId: row.importId,
        importedAt: row.importedAt
      };
    })
  };
}

function normalizeDarkstoreDate_(value) {
  var text = cleanDarkstoreText_(value);
  var iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return isValidDarkstoreDate_(Number(iso[1]), Number(iso[2]), Number(iso[3])) ? text : '';
  var local = text.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  if (!local || !isValidDarkstoreDate_(Number(local[3]), Number(local[2]), Number(local[1]))) return '';
  return local[3] + '-' + ('0' + local[2]).slice(-2) + '-' + ('0' + local[1]).slice(-2);
}

function isValidDarkstoreDate_(year, month, day) {
  var date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function normalizeDarkstoreSap_(value) {
  return cleanDarkstoreText_(value).toUpperCase().replace(/\.0+$/, '').replace(/^0+(?=\d)/, '');
}

function cleanDarkstoreText_(value) {
  return String(value === null || value === undefined ? '' : value).trim().slice(0, 50000);
}

function toDarkstoreNumber_(value, fallback) {
  if (value === '' || value === null || value === undefined) return fallback;
  if (typeof value === 'number') return isFinite(value) ? value : fallback;
  var raw = cleanDarkstoreText_(value).replace(/\s/g, '');
  var normalized = raw.indexOf(',') >= 0
    ? raw.replace(/\./g, '').replace(',', '.')
    : /^-?\d{1,3}(\.\d{3})+$/.test(raw)
      ? raw.replace(/\./g, '')
      : raw;
  var numberValue = Number(normalized);
  return isFinite(numberValue) ? numberValue : fallback;
}

function isBlankDarkstoreValue_(value) {
  return value === '' || value === null || value === undefined;
}

function jsonDarkstoreStock_(value) {
  return ContentService
    .createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}
