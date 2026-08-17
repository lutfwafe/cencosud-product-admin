type CacheStore = 'products' | 'movements';

interface CacheRecord {
  id: string;
}

interface MetaRecord<T = unknown> {
  key: string;
  value: T;
}

/**
 * Caché propio de la aplicación. No depende de que Firestore consiga el lease
 * de persistencia, por lo que sobrevive recargas, pestañas múltiples y HMR.
 */
export class FirestoreIndexedCache {
  private readonly databaseName = 'darkstore-firestore-cache-v2';
  private readonly databaseVersion = 1;
  private databasePromise: Promise<IDBDatabase | null> | null = null;

  async getAll<T extends CacheRecord>(storeName: CacheStore): Promise<T[]> {
    const database = await this.openDatabase();
    if (!database) return [];

    return new Promise<T[]>((resolve) => {
      const request = database.transaction(storeName, 'readonly').objectStore(storeName).getAll();
      request.onsuccess = () => resolve((request.result || []) as T[]);
      request.onerror = () => resolve([]);
    });
  }

  async replaceAll<T extends CacheRecord>(storeName: CacheStore, records: T[]): Promise<void> {
    const database = await this.openDatabase();
    if (!database) return;

    await new Promise<void>((resolve) => {
      const transaction = database.transaction(storeName, 'readwrite');
      const store = transaction.objectStore(storeName);
      store.clear();
      records.forEach(record => store.put(record));
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => resolve();
      transaction.onabort = () => resolve();
    });
  }

  async applyChanges<T extends CacheRecord>(
    storeName: CacheStore,
    upserts: T[],
    deletedIds: string[]
  ): Promise<void> {
    const database = await this.openDatabase();
    if (!database || (!upserts.length && !deletedIds.length)) return;

    await new Promise<void>((resolve) => {
      const transaction = database.transaction(storeName, 'readwrite');
      const store = transaction.objectStore(storeName);
      upserts.forEach(record => store.put(record));
      deletedIds.forEach(id => store.delete(id));
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => resolve();
      transaction.onabort = () => resolve();
    });
  }

  async getMeta<T>(key: string): Promise<T | null> {
    const database = await this.openDatabase();
    if (!database) return null;

    return new Promise<T | null>((resolve) => {
      const request = database.transaction('meta', 'readonly').objectStore('meta').get(key);
      request.onsuccess = () => resolve((request.result as MetaRecord<T> | undefined)?.value ?? null);
      request.onerror = () => resolve(null);
    });
  }

  async setMeta<T>(key: string, value: T): Promise<void> {
    const database = await this.openDatabase();
    if (!database) return;

    await new Promise<void>((resolve) => {
      const transaction = database.transaction('meta', 'readwrite');
      transaction.objectStore('meta').put({ key, value } as MetaRecord<T>);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => resolve();
      transaction.onabort = () => resolve();
    });
  }

  private openDatabase(): Promise<IDBDatabase | null> {
    if (this.databasePromise) return this.databasePromise;

    this.databasePromise = new Promise<IDBDatabase | null>((resolve) => {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }

      const request = indexedDB.open(this.databaseName, this.databaseVersion);

      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains('products')) {
          database.createObjectStore('products', { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains('movements')) {
          database.createObjectStore('movements', { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains('meta')) {
          database.createObjectStore('meta', { keyPath: 'key' });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    });

    return this.databasePromise;
  }
}
