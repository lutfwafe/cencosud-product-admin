export interface Product {
    id?: string;
    name: string;
    sap: string;        // Artículo SAP (código interno DarkStore)
    ean: string;        // Código de barra de la unidad
    dun14?: string;     // Código de barra de la caja / bulto (Opcional)
    location: string;   // Ubicación física (Ej: RACK-A01, MOD-05)
    stock: number;
    unitsPerBox: number;
    category?: 'seco' | 'nonfood' | 'congelado' | 'refrigerado' | string;
    darkStoreStock?: number | null;
    darkStoreStockTransfer?: number | null;
    darkStoreStockUom?: string;
    darkStoreStockDate?: string;
    darkStoreStockImportedAt?: string;
}
