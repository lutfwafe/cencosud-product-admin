# Stock DarkStore en Google Sheets

El archivo `darkstore-stock.gs` agrega una única hoja llamada exactamente **Stock DarkStore**. Cada importación añade una fila por SAP y conserva la fecha y hora generada por el servidor, por lo que la misma hoja sirve como stock vigente e historial. No crea hojas auxiliares ni escribe estos datos en Firebase.

El módulo abre explícitamente el documento `18KEoPKME0SPeXtbWDBvQnHhwjAKK7JTlnF97sKJo0Wk` con `SpreadsheetApp.openById()`. Esto evita que un Web App sin hoja activa cree `Stock DarkStore` en otro documento. La cuenta que ejecuta el despliegue debe tener permiso de edición sobre ese archivo.

## Integración con el Apps Script existente

1. Copia `darkstore-stock.gs` al proyecto Apps Script que publica el Web App usado por la aplicación.
2. Al comienzo de `doGet(e)`, agrega:

```javascript
var darkstoreResponse = tryHandleDarkstoreStockGet_(e);
if (darkstoreResponse) return darkstoreResponse;
```

3. En `doPost(e)`, después de convertir `e.postData.contents` al objeto `payload`, agrega:

```javascript
var darkstoreResponse = tryHandleDarkstoreStockPost_(payload);
if (darkstoreResponse) return darkstoreResponse;
```

4. Verifica que el manejador se ejecute antes de la respuesta genérica de movimientos del script existente.
5. Publica una nueva versión del Web App conservando la misma URL y acceso que utiliza actualmente DarkStore.

## Contrato

- `GET ?action=getDarkstoreStock`: devuelve el último bloque contiguo agregado.
- `GET ?action=getDarkstoreStockHistory&limit=30`: devuelve resúmenes de las cargas más recientes.
- `POST { action: "upload_darkstore_stock", ... }`: valida y agrega el snapshot completo.

La hoja se crea automáticamente en la primera lectura o carga. Si ya existe, sus 16 encabezados deben coincidir exactamente; ante una diferencia el módulo se detiene sin escribir. Una importación idéntica conserva el mismo `ID carga` y no se duplica; una carga distinta se agrega al final con su propia fecha y hora.

Las lecturas no recorren las 16 columnas de todo el historial: el stock vigente se obtiene desde el último bloque contiguo y el historial se recorre hacia atrás en bloques hasta completar el límite solicitado. La comprobación idempotente busca el `ID carga` solamente en su columna.

La interfaz acepta reportes de texto `TXT`, `CSV` o `TSV` con las columnas `Fecha`, `Cód. Loc.`, `Cód. SKU`, `Descripción`, `Stock L.U.` y `UME/S`. Un `.xls` o `.xlsx` binario debe exportarse primero a uno de esos formatos.
