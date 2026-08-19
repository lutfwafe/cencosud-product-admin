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
