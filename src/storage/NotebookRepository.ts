import {
  AppSettings,
  Asset,
  createId,
  DEFAULT_PAGE_SIZE,
  DEFAULT_SETTINGS,
  Notebook,
  Page,
  PaperType,
  SCHEMA_VERSION,
} from '../types';
import {
  ExportAssetPayload,
  migratePage,
  migrateSettings,
  ProjectBackupBundle,
  validateBackupBundle,
} from './schema';

const DB_NAME = 'alkurras_db';
const DB_VERSION = 1;
const SETTINGS_KEY = 'alkurras_settings_v1';

const STORE_NOTEBOOKS = 'notebooks';
const STORE_PAGES = 'pages';
const STORE_ASSETS = 'assets';
const STORE_META = 'meta';

const COVER_COLORS = ['#c95d46', '#7f5af0', '#2555a8', '#237a57', '#1b8ea6', '#d96b27'];

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NOTEBOOKS)) {
        db.createObjectStore(STORE_NOTEBOOKS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_PAGES)) {
        const pageStore = db.createObjectStore(STORE_PAGES, { keyPath: 'id' });
        pageStore.createIndex('notebookId', 'notebookId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_ASSETS)) {
        db.createObjectStore(STORE_ASSETS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('فشل فتح قاعدة البيانات المحلية IndexedDB'));
  });
}

function idbReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('فشل تنفيذ عملية IndexedDB'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('فشلت معاملة IndexedDB'));
    tx.onabort = () => reject(tx.error ?? new Error('أُلغيت معاملة IndexedDB'));
  });
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS, arms: { ...DEFAULT_SETTINGS.arms } };
    return migrateSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_SETTINGS, arms: { ...DEFAULT_SETTINGS.arms } };
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...settings, schemaVersion: SCHEMA_VERSION }));
  } catch {
    // Ignore quota errors on small settings silently
  }
}

export function createBlankPage(
  notebookId: string,
  paperType: PaperType = 'lined',
  showMargin = true
): Page {
  const now = Date.now();
  return {
    id: createId('pg'),
    notebookId,
    size: { ...DEFAULT_PAGE_SIZE },
    paperType,
    showMargin,
    elements: [],
    createdAt: now,
    updatedAt: now,
  };
}

export function createNewNotebookRecord(
  title: string,
  paperType: PaperType = 'lined',
  showMargin = true,
  colorIndex = 0
): { notebook: Notebook; firstPage: Page } {
  const now = Date.now();
  const id = createId('nb');
  const firstPage = createBlankPage(id, paperType, showMargin);
  const notebook: Notebook = {
    id,
    title: title.trim() || 'كراس جديد',
    pageIds: [firstPage.id],
    createdAt: now,
    updatedAt: now,
    coverColor: COVER_COLORS[Math.abs(colorIndex) % COVER_COLORS.length],
  };
  return { notebook, firstPage };
}

/**
 * Repository wrapping IndexedDB for notebooks, pages, and image Blob assets.
 * Supports schema versioning, atomic saves, backups export/import, and safe error reporting.
 */
export class NotebookRepository {
  private dbPromise: Promise<IDBDatabase> | null = null;

  private getDb(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = openDatabase();
    }
    return this.dbPromise;
  }

  async close(): Promise<void> {
    if (!this.dbPromise) return;
    const db = await this.dbPromise;
    db.close();
    this.dbPromise = null;
  }

  async listNotebooks(): Promise<Notebook[]> {
    const db = await this.getDb();
    const tx = db.transaction(STORE_NOTEBOOKS, 'readonly');
    const items = await idbReq<Notebook[]>(tx.objectStore(STORE_NOTEBOOKS).getAll());
    await txDone(tx);
    return items.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async getNotebook(id: string): Promise<Notebook | null> {
    const db = await this.getDb();
    const tx = db.transaction(STORE_NOTEBOOKS, 'readonly');
    const nb = await idbReq<Notebook | undefined>(tx.objectStore(STORE_NOTEBOOKS).get(id));
    await txDone(tx);
    return nb ?? null;
  }

  async saveNotebook(notebook: Notebook): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(STORE_NOTEBOOKS, 'readwrite');
    tx.objectStore(STORE_NOTEBOOKS).put({ ...notebook, updatedAt: Date.now() });
    await txDone(tx);
  }

  async getPagesForNotebook(notebook: Notebook): Promise<Page[]> {
    const db = await this.getDb();
    const tx = db.transaction(STORE_PAGES, 'readonly');
    const store = tx.objectStore(STORE_PAGES);
    const results: Page[] = [];

    for (const pageId of notebook.pageIds) {
      const raw = await idbReq<unknown>(store.get(pageId));
      const migrated = migratePage(raw);
      if (migrated) results.push(migrated);
    }
    await txDone(tx);
    return results;
  }

  async savePage(page: Page): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction([STORE_PAGES, STORE_NOTEBOOKS], 'readwrite');
    const pageCopy: Page = { ...page, updatedAt: Date.now() };
    tx.objectStore(STORE_PAGES).put(pageCopy);

    const nbReq = tx.objectStore(STORE_NOTEBOOKS).get(page.notebookId);
    nbReq.onsuccess = () => {
      const nb = nbReq.result as Notebook | undefined;
      if (nb) {
        tx.objectStore(STORE_NOTEBOOKS).put({ ...nb, updatedAt: Date.now() });
      }
    };
    await txDone(tx);
  }

  async saveNotebookWithPages(notebook: Notebook, pages: Page[]): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction([STORE_NOTEBOOKS, STORE_PAGES], 'readwrite');
    tx.objectStore(STORE_NOTEBOOKS).put(notebook);
    const pageStore = tx.objectStore(STORE_PAGES);
    for (const pg of pages) {
      pageStore.put(pg);
    }
    await txDone(tx);
  }

  async deletePage(notebook: Notebook, pageId: string): Promise<Notebook> {
    const db = await this.getDb();
    const updatedNb: Notebook = {
      ...notebook,
      pageIds: notebook.pageIds.filter((id) => id !== pageId),
      updatedAt: Date.now(),
    };
    const tx = db.transaction([STORE_NOTEBOOKS, STORE_PAGES], 'readwrite');
    tx.objectStore(STORE_PAGES).delete(pageId);
    tx.objectStore(STORE_NOTEBOOKS).put(updatedNb);
    await txDone(tx);
    return updatedNb;
  }

  async duplicateNotebook(notebook: Notebook, titleSuffix = ' (نسخة)'): Promise<{ notebook: Notebook; pages: Page[] }> {
    const origPages = await this.getPagesForNotebook(notebook);
    const now = Date.now();
    const newNbId = createId('nb');
    const newPages: Page[] = [];
    const newPageIds: string[] = [];

    for (const pg of origPages) {
      const newPageId = createId('pg');
      newPageIds.push(newPageId);
      newPages.push({
        ...pg,
        id: newPageId,
        notebookId: newNbId,
        elements: pg.elements.map((el) => ({
          ...el,
          id: createId('el'),
          pageId: newPageId,
        })),
        createdAt: now,
        updatedAt: now,
      });
    }

    const newNb: Notebook = {
      ...notebook,
      id: newNbId,
      title: `${notebook.title}${titleSuffix}`,
      pageIds: newPageIds,
      createdAt: now,
      updatedAt: now,
    };

    await this.saveNotebookWithPages(newNb, newPages);
    return { notebook: newNb, pages: newPages };
  }

  async deleteNotebook(notebook: Notebook): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction([STORE_NOTEBOOKS, STORE_PAGES], 'readwrite');
    const pageStore = tx.objectStore(STORE_PAGES);
    for (const pid of notebook.pageIds) {
      pageStore.delete(pid);
    }
    tx.objectStore(STORE_NOTEBOOKS).delete(notebook.id);
    await txDone(tx);
  }

  async saveAsset(asset: Asset): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(STORE_ASSETS, 'readwrite');
    tx.objectStore(STORE_ASSETS).put(asset);
    await txDone(tx);
  }

  async getAsset(id: string): Promise<Asset | null> {
    const db = await this.getDb();
    const tx = db.transaction(STORE_ASSETS, 'readonly');
    const asset = await idbReq<Asset | undefined>(tx.objectStore(STORE_ASSETS).get(id));
    await txDone(tx);
    return asset ?? null;
  }

  async listAssets(): Promise<Asset[]> {
    const db = await this.getDb();
    const tx = db.transaction(STORE_ASSETS, 'readonly');
    const items = await idbReq<Asset[]>(tx.objectStore(STORE_ASSETS).getAll());
    await txDone(tx);
    return items;
  }

  async exportBackup(settings?: AppSettings): Promise<ProjectBackupBundle> {
    const notebooks = await this.listNotebooks();
    const db = await this.getDb();
    const tx = db.transaction([STORE_PAGES, STORE_ASSETS], 'readonly');
    const allPagesRaw = await idbReq<unknown[]>(tx.objectStore(STORE_PAGES).getAll());
    const allAssets = await idbReq<Asset[]>(tx.objectStore(STORE_ASSETS).getAll());
    await txDone(tx);

    const pages = allPagesRaw
      .map((p) => migratePage(p))
      .filter((p): p is Page => p !== null);

    const assets: ExportAssetPayload[] = [];
    for (const asset of allAssets) {
      const dataUrl = await blobToDataUrl(asset.blob);
      assets.push({
        id: asset.id,
        mimeType: asset.mimeType,
        width: asset.width,
        height: asset.height,
        dataUrl,
      });
    }

    return {
      format: 'alkurras-backup',
      schemaVersion: SCHEMA_VERSION,
      exportedAt: Date.now(),
      notebooks,
      pages,
      assets,
      settings,
    };
  }

  async importBackup(rawJson: unknown): Promise<{ notebooks: Notebook[]; settings?: Partial<AppSettings> }> {
    const validated = validateBackupBundle(rawJson);
    if (!validated.valid) {
      throw new Error(validated.error);
    }
    const { bundle } = validated;
    const db = await this.getDb();
    const tx = db.transaction([STORE_NOTEBOOKS, STORE_PAGES, STORE_ASSETS], 'readwrite');
    const nbStore = tx.objectStore(STORE_NOTEBOOKS);
    const pgStore = tx.objectStore(STORE_PAGES);
    const assetStore = tx.objectStore(STORE_ASSETS);

    for (const nb of bundle.notebooks) {
      nbStore.put(nb);
    }
    for (const pg of bundle.pages) {
      pgStore.put(pg);
    }
    for (const a of bundle.assets) {
      const blob = dataUrlToBlob(a.dataUrl, a.mimeType);
      assetStore.put({
        id: a.id,
        blob,
        mimeType: a.mimeType,
        width: a.width,
        height: a.height,
        createdAt: Date.now(),
      } satisfies Asset);
    }
    await txDone(tx);
    return { notebooks: bundle.notebooks, settings: bundle.settings };
  }
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('تعذر قراءة الصورة'));
    reader.readAsDataURL(blob);
  });
}

export function dataUrlToBlob(dataUrl: string, fallbackMime = 'image/png'): Blob {
  const parts = dataUrl.split(',');
  const mimeMatch = parts[0].match(/:(.*?);/);
  const mime = mimeMatch ? mimeMatch[1] : fallbackMime;
  const binStr = atob(parts[1] || '');
  const len = binStr.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

/**
 * Compresses large inserted images on device while preserving crisp readability for notes/diagrams.
 */
export async function compressImageFile(
  file: File,
  maxDimension = 1600,
  quality = 0.85
): Promise<{ blob: Blob; mimeType: string; width: number; height: number }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('تعذر تحميل الصورة المختارة'));
      el.src = objectUrl;
    });

    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    const scale = Math.min(1, maxDimension / Math.max(natW, natH));
    const targetW = Math.max(1, Math.round(natW * scale));
    const targetH = Math.max(1, Math.round(natH * scale));

    // Skip re-encoding if already small and PNG/WebP
    if (scale === 1 && file.size < 450 * 1024) {
      return {
        blob: file,
        mimeType: file.type || 'image/png',
        width: natW,
        height: natH,
      };
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { blob: file, mimeType: file.type || 'image/png', width: natW, height: natH };
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const outMime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('فشل ضغط الصورة'))),
        outMime,
        quality
      );
    });

    return { blob, mimeType: outMime, width: targetW, height: targetH };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
