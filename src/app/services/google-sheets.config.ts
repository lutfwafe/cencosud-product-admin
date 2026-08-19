import { environment } from 'src/environments/environment';

/** Única URL pública usada por todas las lecturas y escrituras de Google Sheets. */
export const GOOGLE_SHEETS_WEB_APP_URL = environment.googleSheetsWebAppUrl;

/** Evita que una respuesta lenta de Apps Script deje una vista esperando indefinidamente. */
export const GOOGLE_SHEETS_HTTP_OPTIONS = {
  connectTimeout: 12_000,
  readTimeout: 30_000
};
