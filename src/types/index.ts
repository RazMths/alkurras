// Core domain types for AlKurras | الكُرّاس

export type ToolId =
  | 'pen'
  | 'pencil'
  | 'highlighter'
  | 'eraser'
  | 'select'
  | 'shape'
  | 'text'
  | 'image'
  | 'hand';

export type EraserMode = 'stroke' | 'partial';

export type SelectionMode = 'rect' | 'lasso';

export type ShapeKind = 'line' | 'arrow' | 'circle' | 'rect' | 'triangle';

export type PaperType = 'lined' | 'grid' | 'dot' | 'blank';

export type InputMode = 'pen' | 'touch-draw' | 'hand';

export type InputState =
  | 'idle'
  | 'drawing'
  | 'erasing'
  | 'selecting'
  | 'panning'
  | 'pinching'
  | 'shaping';

export type AccentTheme = 'purple' | 'terracotta';

export type ToolbarPosition = 'top' | 'bottom';

export type PresentationFrame = 'none' | '9:16' | '16:9';

export type PerformanceMode = 'auto' | 'quality' | 'balanced' | 'fast';

/**
 * Vector stroke point: [x, y, pressure, timeMs]
 * Stored in page-local coordinates.
 */
export type StrokePoint = [number, number, number, number];

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface BaseElement {
  id: string;
  pageId: string;
  createdAt: number;
  updatedAt: number;
  bounds?: Bounds;
}

export interface StrokeElement extends BaseElement {
  type: 'stroke';
  tool: 'pen' | 'pencil' | 'highlighter';
  color: string;
  width: number;
  opacity: number;
  smoothing: number;
  points: StrokePoint[];
}

export interface ShapeElement extends BaseElement {
  type: 'shape';
  shapeKind: ShapeKind;
  color: string;
  strokeWidth: number;
  fillColor: string | null;
  opacity: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface TextElement extends BaseElement {
  type: 'text';
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: number;
  color: string;
  direction: 'rtl' | 'ltr';
  fontFamily: 'arabic' | 'math';
  bold?: boolean;
}

export interface ImageElement extends BaseElement {
  type: 'image';
  assetId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  naturalWidth: number;
  naturalHeight: number;
  opacity: number;
}

export type CanvasElement =
  | StrokeElement
  | ShapeElement
  | TextElement
  | ImageElement;

export interface PageSize {
  width: number;
  height: number;
}

export interface Page {
  id: string;
  notebookId: string;
  size: PageSize;
  paperType: PaperType;
  showMargin: boolean;
  elements: CanvasElement[];
  createdAt: number;
  updatedAt: number;
}

export interface Notebook {
  id: string;
  title: string;
  pageIds: string[];
  createdAt: number;
  updatedAt: number;
  coverColor?: string;
}

export interface Asset {
  id: string;
  blob: Blob;
  mimeType: string;
  width: number;
  height: number;
  createdAt: number;
}

export interface ArmSettings {
  enabled: boolean;
  scale: number; // 0.65 - 1.35
  opacity: number; // 0.25 - 1.0
  handedness: 'right' | 'left';
  idleTimeoutMs: number; // 300 - 3000
  reducedMotion: boolean;
  showAccessory: boolean;
}

export interface AppSettings {
  lastNotebookId: string | null;
  lastPageId: string | null;
  activeTool: ToolId;
  color: string;
  customColors: string[];
  width: number;
  highlighterWidth: number;
  eraserWidth: number;
  eraserMode: EraserMode;
  selectionMode: SelectionMode;
  shapeKind: ShapeKind;
  shapeFilled: boolean;
  smoothing: number; // 0 - 1
  inputMode: InputMode;
  twoFingerTapUndo: boolean; // Disabled by default until tested
  accentTheme: AccentTheme;
  toolbarPosition: ToolbarPosition;
  propertiesCollapsed: boolean;
  performanceMode: PerformanceMode;
  presentationFrame: PresentationFrame;
  defaultPaperType: PaperType;
  defaultShowMargin: boolean;
  arms: ArmSettings;
  schemaVersion: number;
}

export interface CameraState {
  scrollX: number; // Viewport pan offset X in CSS px (page space shift)
  scrollY: number; // Viewport pan offset Y in CSS px (0 = top of page 0)
  zoom: number; // 0.4 - 3.5
}

export interface PageLayout {
  pageId: string;
  index: number;
  topY: number; // Page top in document vertical space (before zoom)
  leftX: number; // Page left in document horizontal space (centered around 0)
  width: number;
  height: number;
}

export interface PresetColor {
  id: string;
  label: string;
  hex: string;
}

export const PRESET_COLORS: PresetColor[] = [
  { id: 'black', label: 'أسود', hex: '#1e2433' },
  { id: 'red', label: 'أحمر', hex: '#c83e3b' },
  { id: 'orange', label: 'برتقالي', hex: '#d96b27' },
  { id: 'green', label: 'أخضر', hex: '#237a57' },
  { id: 'cyan', label: 'سماوي', hex: '#1b8ea6' },
  { id: 'blue', label: 'أزرق', hex: '#2555a8' },
  { id: 'purple', label: 'بنفسجي', hex: '#6c47a6' },
  { id: 'pink', label: 'وردي', hex: '#c4457b' },
];

export const STROKE_WIDTH_PRESETS = [
  { id: 'xs', label: 'رفيع', value: 2 },
  { id: 'sm', label: 'متوسط', value: 4 },
  { id: 'md', label: 'واضح', value: 7 },
  { id: 'lg', label: 'عريض', value: 12 },
];

export const DEFAULT_PAGE_SIZE: PageSize = {
  width: 794, // A4 portrait at 96 DPI
  height: 1123,
};

export const PAGE_GAP = 28;
export const SCHEMA_VERSION = 1;

export const DEFAULT_SETTINGS: AppSettings = {
  lastNotebookId: null,
  lastPageId: null,
  activeTool: 'pen',
  color: '#1e2433',
  customColors: [],
  width: 3.5,
  highlighterWidth: 20,
  eraserWidth: 24,
  eraserMode: 'stroke',
  selectionMode: 'rect',
  shapeKind: 'rect',
  shapeFilled: false,
  smoothing: 0.55,
  inputMode: 'pen',
  twoFingerTapUndo: false,
  accentTheme: 'terracotta',
  toolbarPosition: 'top',
  propertiesCollapsed: false,
  performanceMode: 'auto',
  presentationFrame: 'none',
  defaultPaperType: 'lined',
  defaultShowMargin: true,
  arms: {
    enabled: true,
    scale: 0.92,
    opacity: 0.92,
    handedness: 'right',
    idleTimeoutMs: 800,
    reducedMotion: false,
    showAccessory: true,
  },
  schemaVersion: SCHEMA_VERSION,
};

export function createId(prefix = 'el'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}
