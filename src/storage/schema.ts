import {
  AppSettings,
  CanvasElement,
  DEFAULT_PAGE_SIZE,
  DEFAULT_SETTINGS,
  Notebook,
  Page,
  PaperType,
  SCHEMA_VERSION,
} from '../types';

export interface ExportAssetPayload {
  id: string;
  mimeType: string;
  width: number;
  height: number;
  dataUrl: string;
}

export interface ProjectBackupBundle {
  format: 'alkurras-backup';
  schemaVersion: number;
  exportedAt: number;
  notebooks: Notebook[];
  pages: Page[];
  assets: ExportAssetPayload[];
  settings?: Partial<AppSettings>;
}

const VALID_PAPER_TYPES = new Set<PaperType>(['lined', 'grid', 'dot', 'blank']);

export function migrateSettings(raw: unknown): AppSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_SETTINGS, arms: { ...DEFAULT_SETTINGS.arms } };
  }
  const obj = raw as Record<string, unknown>;
  const armsRaw = (obj.arms && typeof obj.arms === 'object' ? obj.arms : {}) as Record<string, unknown>;

  return {
    ...DEFAULT_SETTINGS,
    lastNotebookId: typeof obj.lastNotebookId === 'string' ? obj.lastNotebookId : null,
    lastPageId: typeof obj.lastPageId === 'string' ? obj.lastPageId : null,
    activeTool: isValidTool(obj.activeTool) ? obj.activeTool : DEFAULT_SETTINGS.activeTool,
    color: typeof obj.color === 'string' ? obj.color : DEFAULT_SETTINGS.color,
    customColors: Array.isArray(obj.customColors)
      ? obj.customColors.filter((c): c is string => typeof c === 'string').slice(0, 12)
      : [],
    width: clampNum(obj.width, 1, 32, DEFAULT_SETTINGS.width),
    highlighterWidth: clampNum(obj.highlighterWidth, 8, 48, DEFAULT_SETTINGS.highlighterWidth),
    eraserWidth: clampNum(obj.eraserWidth, 8, 64, DEFAULT_SETTINGS.eraserWidth),
    eraserMode: obj.eraserMode === 'partial' ? 'partial' : 'stroke',
    selectionMode: obj.selectionMode === 'lasso' ? 'lasso' : 'rect',
    shapeKind: isValidShapeKind(obj.shapeKind) ? obj.shapeKind : DEFAULT_SETTINGS.shapeKind,
    shapeFilled: Boolean(obj.shapeFilled),
    smoothing: clampNum(obj.smoothing, 0, 1, DEFAULT_SETTINGS.smoothing),
    inputMode:
      obj.inputMode === 'touch-draw' || obj.inputMode === 'hand' ? obj.inputMode : 'pen',
    twoFingerTapUndo: Boolean(obj.twoFingerTapUndo),
    accentTheme: obj.accentTheme === 'purple' ? 'purple' : 'terracotta',
    toolbarPosition: obj.toolbarPosition === 'bottom' ? 'bottom' : 'top',
    propertiesCollapsed: Boolean(obj.propertiesCollapsed),
    performanceMode:
      obj.performanceMode === 'quality' ||
      obj.performanceMode === 'balanced' ||
      obj.performanceMode === 'fast'
        ? obj.performanceMode
        : 'auto',
    presentationFrame:
      obj.presentationFrame === '9:16' || obj.presentationFrame === '16:9'
        ? obj.presentationFrame
        : 'none',
    defaultPaperType:
      typeof obj.defaultPaperType === 'string' && VALID_PAPER_TYPES.has(obj.defaultPaperType as PaperType)
        ? (obj.defaultPaperType as PaperType)
        : DEFAULT_SETTINGS.defaultPaperType,
    defaultShowMargin:
      typeof obj.defaultShowMargin === 'boolean'
        ? obj.defaultShowMargin
        : DEFAULT_SETTINGS.defaultShowMargin,
    arms: {
      enabled: typeof armsRaw.enabled === 'boolean' ? armsRaw.enabled : DEFAULT_SETTINGS.arms.enabled,
      scale: clampNum(armsRaw.scale, 0.65, 1.35, DEFAULT_SETTINGS.arms.scale),
      opacity: clampNum(armsRaw.opacity, 0.25, 1.0, DEFAULT_SETTINGS.arms.opacity),
      handedness: armsRaw.handedness === 'left' ? 'left' : 'right',
      idleTimeoutMs: clampNum(armsRaw.idleTimeoutMs, 300, 3000, DEFAULT_SETTINGS.arms.idleTimeoutMs),
      reducedMotion: Boolean(armsRaw.reducedMotion),
      showAccessory:
        typeof armsRaw.showAccessory === 'boolean'
          ? armsRaw.showAccessory
          : DEFAULT_SETTINGS.arms.showAccessory,
    },
    schemaVersion: SCHEMA_VERSION,
  };
}

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, v));
}

function isValidTool(v: unknown): v is AppSettings['activeTool'] {
  return (
    v === 'pen' ||
    v === 'pencil' ||
    v === 'highlighter' ||
    v === 'eraser' ||
    v === 'select' ||
    v === 'shape' ||
    v === 'text' ||
    v === 'image' ||
    v === 'hand'
  );
}

function isValidShapeKind(v: unknown): v is AppSettings['shapeKind'] {
  return v === 'line' || v === 'arrow' || v === 'circle' || v === 'rect' || v === 'triangle';
}

export function migratePage(raw: unknown): Page | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  if (typeof p.id !== 'string' || typeof p.notebookId !== 'string') return null;

  const sizeObj = p.size as Record<string, unknown> | undefined;
  const width = clampNum(sizeObj?.width, 320, 4000, DEFAULT_PAGE_SIZE.width);
  const height = clampNum(sizeObj?.height, 320, 6000, DEFAULT_PAGE_SIZE.height);
  const paperType =
    typeof p.paperType === 'string' && VALID_PAPER_TYPES.has(p.paperType as PaperType)
      ? (p.paperType as PaperType)
      : 'lined';

  const elements = Array.isArray(p.elements)
    ? p.elements.filter((el): el is CanvasElement => isValidElement(el))
    : [];

  return {
    id: p.id,
    notebookId: p.notebookId,
    size: { width, height },
    paperType,
    showMargin: typeof p.showMargin === 'boolean' ? p.showMargin : true,
    elements,
    createdAt: typeof p.createdAt === 'number' ? p.createdAt : Date.now(),
    updatedAt: typeof p.updatedAt === 'number' ? p.updatedAt : Date.now(),
  };
}

function isValidElement(raw: unknown): raw is CanvasElement {
  if (!raw || typeof raw !== 'object') return false;
  const el = raw as Record<string, unknown>;
  if (typeof el.id !== 'string' || typeof el.pageId !== 'string' || typeof el.type !== 'string') {
    return false;
  }
  if (el.type === 'stroke') {
    return Array.isArray(el.points) && typeof el.color === 'string' && typeof el.width === 'number';
  }
  if (el.type === 'shape') {
    return typeof el.shapeKind === 'string' && typeof el.x1 === 'number' && typeof el.y1 === 'number';
  }
  if (el.type === 'text') {
    return typeof el.text === 'string' && typeof el.x === 'number' && typeof el.y === 'number';
  }
  if (el.type === 'image') {
    return typeof el.assetId === 'string' && typeof el.x === 'number' && typeof el.y === 'number';
  }
  return false;
}

export function validateBackupBundle(raw: unknown): {
  valid: true;
  bundle: ProjectBackupBundle;
} | {
  valid: false;
  error: string;
} {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: 'الملف غير صالح: الصيغة ليست JSON صحيحًا.' };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.format !== 'alkurras-backup') {
    return { valid: false, error: 'هذا الملف ليس نسخة احتياطية من تطبيق الكُرّاس.' };
  }
  if (!Array.isArray(obj.notebooks) || !Array.isArray(obj.pages)) {
    return { valid: false, error: 'الملف يفتقد بيانات الكراريس أو الصفحات.' };
  }

  const notebooks: Notebook[] = [];
  for (const nb of obj.notebooks) {
    if (!nb || typeof nb !== 'object') continue;
    const rec = nb as Record<string, unknown>;
    if (typeof rec.id !== 'string' || typeof rec.title !== 'string' || !Array.isArray(rec.pageIds)) {
      continue;
    }
    notebooks.push({
      id: rec.id,
      title: rec.title,
      pageIds: rec.pageIds.filter((id): id is string => typeof id === 'string'),
      createdAt: typeof rec.createdAt === 'number' ? rec.createdAt : Date.now(),
      updatedAt: typeof rec.updatedAt === 'number' ? rec.updatedAt : Date.now(),
      coverColor: typeof rec.coverColor === 'string' ? rec.coverColor : undefined,
    });
  }

  if (notebooks.length === 0) {
    return { valid: false, error: 'لا توجد كراريس صالحة داخل النسخة الاحتياطية.' };
  }

  const pages: Page[] = [];
  for (const pg of obj.pages) {
    const migrated = migratePage(pg);
    if (migrated) pages.push(migrated);
  }

  const assets: ExportAssetPayload[] = [];
  if (Array.isArray(obj.assets)) {
    for (const a of obj.assets) {
      if (!a || typeof a !== 'object') continue;
      const rec = a as Record<string, unknown>;
      if (
        typeof rec.id === 'string' &&
        typeof rec.mimeType === 'string' &&
        typeof rec.dataUrl === 'string' &&
        rec.dataUrl.startsWith('data:')
      ) {
        assets.push({
          id: rec.id,
          mimeType: rec.mimeType,
          width: clampNum(rec.width, 1, 10000, 800),
          height: clampNum(rec.height, 1, 10000, 600),
          dataUrl: rec.dataUrl,
        });
      }
    }
  }

  return {
    valid: true,
    bundle: {
      format: 'alkurras-backup',
      schemaVersion: typeof obj.schemaVersion === 'number' ? obj.schemaVersion : 1,
      exportedAt: typeof obj.exportedAt === 'number' ? obj.exportedAt : Date.now(),
      notebooks,
      pages,
      assets,
      settings: obj.settings && typeof obj.settings === 'object' ? (obj.settings as Partial<AppSettings>) : undefined,
    },
  };
}
