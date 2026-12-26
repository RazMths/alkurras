import {
  AppSettings,
  Bounds,
  CameraState,
  CanvasElement,
  createId,
  ImageElement,
  InputState,
  Page,
  PaperType,
  PerformanceMode,
  ShapeElement,
  StrokeElement,
  StrokePoint,
  TextElement,
} from '../types';
import {
  computePageLayouts,
  CoordinateMapper,
  MIN_ZOOM,
} from './CoordinateMapper';
import {
  computeElementBounds,
  computeStrokeBounds,
  ensureBounds,
  hitTestElement,
  hitTestStroke,
  renderElement,
  renderPaperBackground,
  renderShape,
  renderStroke,
  splitStrokeByEraser,
} from './StrokeRenderer';
import {
  createAddElementsCommand,
  createRemoveElementsCommand,
  createReplaceElementsCommand,
  HistoryManager,
  HistorySnapshot,
} from './HistoryManager';
import {
  cloneElementWithOffset,
  computeResizedBounds,
  computeUnionBounds,
  drawSelectionOverlay,
  hitTestResizeHandle,
  pointInBounds,
  ResizeHandle,
  scaleElementFromBounds,
  selectElementsInLasso,
  selectElementsInRect,
  SelectionPoint,
  translateElement,
} from './SelectionEngine';
import { NormalizedPointerEvent, PointerInputManager } from '../input/PointerInputManager';
import { PinchFrame } from '../input/GestureManager';
import { ArmEventSignal } from '../arms/CartoonArmsOverlay';

export interface TextEditRequest {
  pageId: string;
  elementId: string | null; // null = new text element
  pageX: number;
  pageY: number;
  clientX: number;
  clientY: number;
  initialText: string;
  color: string;
  fontSize: number;
  direction: 'rtl' | 'ltr';
  fontFamily: 'arabic' | 'math';
  width: number;
}

export interface EngineSelectionState {
  pageId: string | null;
  ids: string[];
}

export interface EngineCallbacks {
  onHistoryChange(snap: HistorySnapshot): void;
  onPageIndexChange(index: number, pageId: string): void;
  onZoomChange(zoom: number): void;
  onInputStateChange(state: InputState): void;
  onPalmRejected(): void;
  onPageDirty(page: Page): void;
  onSelectionChange(sel: EngineSelectionState): void;
  onRequestTextEdit(req: TextEditRequest): void;
  onPerfFpsSample?(fps: number): void;
}

interface PageCacheEntry {
  canvas: HTMLCanvasElement;
  dpr: number;
  dirty: boolean;
  lastUsedAt: number;
}

const MAX_CACHED_PAGES = 8;

export class CanvasEngine {
  private container: HTMLElement;
  private staticCanvas: HTMLCanvasElement;
  private liveCanvas: HTMLCanvasElement;
  private staticCtx: CanvasRenderingContext2D;
  private liveCtx: CanvasRenderingContext2D;

  private pages: Page[] = [];
  private pageById = new Map<string, Page>();
  private pageCaches = new Map<string, PageCacheEntry>();
  private imageBitmaps = new Map<string, HTMLImageElement>();
  private imageUrls = new Map<string, string>();

  private mapper: CoordinateMapper;
  private history = new HistoryManager(220);
  private input: PointerInputManager;
  private settings: AppSettings;
  private cb: EngineCallbacks;
  private armControllerRef: { current: ArmEventSignal | null };

  private dpr = 1;
  private staticDirty = true;
  private liveDirty = false;
  private rafId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;

  // Live drawing / shaping / erasing state
  private liveStroke: StrokeElement | null = null;
  private liveShape: ShapeElement | null = null;
  private eraserCursor: { x: number; y: number } | null = null;
  private activeErasePageId: string | null = null;
  private eraseBeforeSnapshot = new Map<string, CanvasElement>();
  private eraseRemovedIds = new Set<string>();
  private eraseAddedMap = new Map<string, CanvasElement>();

  // Selection interaction state
  private selectedPageId: string | null = null;
  private selectedIds = new Set<string>();
  private selectionModeActive: 'none' | 'marquee' | 'lasso' | 'move' | 'resize' = 'none';
  private selectionStart: SelectionPoint | null = null;
  private selectionCurrent: SelectionPoint | null = null;
  private lassoPoints: SelectionPoint[] = [];
  private dragStartBounds: Bounds | null = null;
  private dragOrigElements = new Map<string, CanvasElement>();
  private activeResizeHandle: ResizeHandle = null;

  // Performance metrics
  private lastReportedPageIdx = -1;
  private lastReportedZoom = -1;
  private frameTimes: number[] = [];
  private lastFrameTimestamp = 0;

  // Track last touch scroll for support gestures
  private lastTouchScrollY = 0;

  constructor(
    container: HTMLElement,
    staticCanvas: HTMLCanvasElement,
    liveCanvas: HTMLCanvasElement,
    settings: AppSettings,
    callbacks: EngineCallbacks,
    armControllerRef: { current: ArmEventSignal | null }
  ) {
    this.container = container;
    this.staticCanvas = staticCanvas;
    this.liveCanvas = liveCanvas;

    const sCtx = staticCanvas.getContext('2d', { alpha: false });
    const lCtx = liveCanvas.getContext('2d', { alpha: true });
    if (!sCtx || !lCtx) {
      throw new Error('Canvas 2D context is not supported');
    }
    this.staticCtx = sCtx;
    this.liveCtx = lCtx;

    this.settings = settings;
    this.cb = callbacks;
    this.armControllerRef = armControllerRef;

    const rect = container.getBoundingClientRect();
    this.mapper = new CoordinateMapper(
      { left: rect.left, top: rect.top, width: Math.max(1, rect.width), height: Math.max(1, rect.height) },
      { scrollX: 0, scrollY: -86, zoom: 1 }
    );

    this.history.subscribe((snap) => this.cb.onHistoryChange(snap));

    this.input = new PointerInputManager({
      getTool: () => this.settings.activeTool,
      getInputMode: () => this.settings.inputMode,
      isTwoFingerTapUndoEnabled: () => this.settings.twoFingerTapUndo,
      onStateChange: (st) => this.cb.onInputStateChange(st),
      onStrokeStart: (ev) => this.handleStrokeStart(ev),
      onStrokeMove: (ev) => this.handleStrokeMove(ev),
      onStrokeEnd: (ev) => this.handleStrokeEnd(ev),
      onStrokeCancel: () => this.handleStrokeCancel(),
      onEraseStart: (ev) => this.handleEraseStart(ev),
      onEraseMove: (ev) => this.handleEraseMove(ev),
      onEraseEnd: () => this.handleEraseEnd(),
      onSelectStart: (ev) => this.handleSelectStart(ev),
      onSelectMove: (ev) => this.handleSelectMove(ev),
      onSelectEnd: () => this.handleSelectEnd(),
      onShapeStart: (ev) => this.handleShapeStart(ev),
      onShapeMove: (ev) => this.handleShapeMove(ev),
      onShapeEnd: () => this.handleShapeEnd(),
      onTextTap: (ev) => this.handleTextTap(ev),
      onPanStart: () => {
        this.lastTouchScrollY = this.mapper.getCamera().scrollY;
      },
      onPanMove: (dx, dy) => this.panByViewportDelta(dx, dy, true),
      onPanEnd: () => {},
      onPinchStart: () => {},
      onPinchMove: (frame) => this.handlePinchMove(frame),
      onPinchEnd: () => {},
      onTwoFingerTapUndo: () => this.undo(),
      onPenHover: (ev) => {
        this.armControllerRef.current?.notifyWriting(ev.clientX, ev.clientY, true);
      },
      onPenLeave: () => {
        this.armControllerRef.current?.notifyWritingEnd();
      },
      onPalmRejected: () => {
        this.cb.onPalmRejected();
      },
      onWheel: (ev) => this.handleWheel(ev),
    });

    this.input.attach(this.container);
    this.updateSize();
    this.observeResize();
    this.scheduleRender();
  }

  private computeEffectiveDpr(mode: PerformanceMode): number {
    const raw = window.devicePixelRatio || 1;
    if (mode === 'fast') return 1;
    if (mode === 'balanced') return Math.min(2, raw);
    if (mode === 'quality') return Math.min(2.5, raw);
    // Auto: crisp up to 2x on tablets/desktops, capped gently if very high DPR
    return Math.min(2, raw);
  }

  private observeResize(): void {
    this.resizeObserver = new ResizeObserver(() => {
      this.updateSize();
    });
    this.resizeObserver.observe(this.container);
  }

  public updateSize(): void {
    const rect = this.container.getBoundingClientRect();
    const width = Math.max(1, Math.floor(rect.width));
    const height = Math.max(1, Math.floor(rect.height));
    const nextDpr = this.computeEffectiveDpr(this.settings.performanceMode);

    const prevVp = this.mapper.getViewport();
    this.mapper.setViewport({ left: rect.left, top: rect.top, width, height });

    // Refit gently when rotating or shrinking from desktop to narrow mobile width
    if (this.pages.length > 0 && Math.abs(prevVp.width - width) > 220) {
      const fit = this.mapper.computeFitZoom(this.pages[0].size.width, 16);
      const cam = this.mapper.getCamera();
      if (cam.zoom > fit * 1.15) {
        this.mapper.setCamera(this.mapper.clampCamera({ ...cam, scrollX: 0, zoom: fit }));
        this.emitCameraState();
      }
    }

    const targetW = Math.round(width * nextDpr);
    const targetH = Math.round(height * nextDpr);
    if (
      this.staticCanvas.width !== targetW ||
      this.staticCanvas.height !== targetH ||
      this.dpr !== nextDpr
    ) {
      this.dpr = nextDpr;
      this.staticCanvas.width = targetW;
      this.staticCanvas.height = targetH;
      this.liveCanvas.width = targetW;
      this.liveCanvas.height = targetH;
      this.staticCanvas.style.width = `${width}px`;
      this.staticCanvas.style.height = `${height}px`;
      this.liveCanvas.style.width = `${width}px`;
      this.liveCanvas.style.height = `${height}px`;

      // Invalidate caches only when DPR changed
      this.pageCaches.forEach((entry) => {
        if (entry.dpr !== nextDpr) entry.dirty = true;
      });
    }

    this.staticDirty = true;
    this.liveDirty = true;
    this.scheduleRender();
  }

  public setSettings(next: AppSettings): void {
    const perfChanged = next.performanceMode !== this.settings.performanceMode;
    const prevTool = this.settings.activeTool;
    this.settings = next;
    if (perfChanged) {
      this.updateSize();
    }
    if (prevTool !== next.activeTool) {
      if (next.activeTool !== 'select' && this.selectedIds.size > 0) {
        this.clearSelection();
      }
      this.eraserCursor = null;
      this.liveDirty = true;
      this.armControllerRef.current?.notifyToolChange(next.activeTool);
      this.scheduleRender();
    }
  }

  public setSpacePan(pressed: boolean): void {
    this.input.setSpacePan(pressed);
  }

  public setPages(pages: Page[], initialPageId?: string | null, resetHistory = true): void {
    this.pages = pages;
    this.pageById.clear();
    for (const p of pages) {
      this.pageById.set(p.id, p);
      // Pre-compute bounds lazily once on load
      for (const el of p.elements) ensureBounds(el);
    }

    // Drop caches for removed pages
    for (const key of this.pageCaches.keys()) {
      if (!this.pageById.has(key)) {
        this.pageCaches.delete(key);
      }
    }

    const layouts = computePageLayouts(pages);
    this.mapper.setLayouts(layouts);

    if (resetHistory) {
      this.history.clear();
      this.clearSelection();
    }

    const fitZoom = this.mapper.computeFitZoom(pages[0]?.size.width ?? 794, 24);
    const currentCam = this.mapper.getCamera();
    const targetPage =
      (initialPageId ? layouts.find((l) => l.pageId === initialPageId) : undefined) ?? layouts[0];

    if (resetHistory && targetPage) {
      const cam = this.mapper.clampCamera({
        scrollX: 0,
        scrollY: targetPage.topY - 88 / fitZoom,
        zoom: fitZoom,
      });
      this.mapper.setCamera(cam);
    } else {
      this.mapper.setCamera(this.mapper.clampCamera(currentCam));
    }

    this.staticDirty = true;
    this.liveDirty = true;
    this.emitCameraState();
    this.scheduleRender();
  }

  public updatePageMeta(pageId: string, patch: { paperType?: PaperType; showMargin?: boolean }): void {
    const page = this.pageById.get(pageId);
    if (!page) return;
    if (patch.paperType !== undefined) page.paperType = patch.paperType;
    if (patch.showMargin !== undefined) page.showMargin = patch.showMargin;
    page.updatedAt = Date.now();
    this.invalidatePageCache(pageId);
    this.cb.onPageDirty(page);
    this.staticDirty = true;
    this.scheduleRender();
  }

  public getPages(): Page[] {
    return this.pages;
  }

  public getPage(pageId: string): Page | undefined {
    return this.pageById.get(pageId);
  }

  public getMapper(): CoordinateMapper {
    return this.mapper;
  }

  public getCamera(): CameraState {
    return this.mapper.getCamera();
  }

  public setZoom(targetZoom: number, anchorVx?: number, anchorVy?: number): void {
    const vp = this.mapper.getViewport();
    const vx = anchorVx ?? vp.width / 2;
    const vy = anchorVy ?? vp.height * 0.45;
    const next = this.mapper.computeZoomAround(vx, vy, targetZoom);
    this.mapper.setCamera(this.mapper.clampCamera(next));
    this.staticDirty = true;
    this.liveDirty = true;
    this.emitCameraState();
    this.armControllerRef.current?.notifySupportActivity(0);
    this.scheduleRender();
  }

  public fitToWidth(): void {
    const page = this.pages[this.mapper.getCurrentPageIndex()] ?? this.pages[0];
    const fitZoom = this.mapper.computeFitZoom(page?.size.width ?? 794, 24);
    const cam = this.mapper.getCamera();
    this.mapper.setCamera(this.mapper.clampCamera({ ...cam, scrollX: 0, zoom: fitZoom }));
    this.staticDirty = true;
    this.liveDirty = true;
    this.emitCameraState();
    this.scheduleRender();
  }

  public scrollToPage(index: number): void {
    const layouts = this.mapper.getLayouts();
    if (layouts.length === 0) return;
    const clampedIdx = Math.max(0, Math.min(layouts.length - 1, index));
    const layout = layouts[clampedIdx];
    const cam = this.mapper.getCamera();
    const next = this.mapper.clampCamera({
      ...cam,
      scrollX: 0,
      scrollY: layout.topY - 82 / cam.zoom,
    });
    this.mapper.setCamera(next);
    this.staticDirty = true;
    this.liveDirty = true;
    this.emitCameraState();
    this.armControllerRef.current?.notifySupportActivity(40);
    this.scheduleRender();
  }

  public panByViewportDelta(dx: number, dy: number, triggerSupportArm = true): void {
    const cam = this.mapper.getCamera();
    const next = this.mapper.clampCamera({
      ...cam,
      scrollX: cam.scrollX - dx / cam.zoom,
      scrollY: cam.scrollY - dy / cam.zoom,
    });
    this.mapper.setCamera(next);
    this.staticDirty = true;
    this.liveDirty = true;
    this.emitCameraState();
    if (triggerSupportArm && Math.abs(dx) + Math.abs(dy) > 1.5) {
      this.armControllerRef.current?.notifySupportActivity(-dy);
    }
    this.scheduleRender();
  }

  private handlePinchMove(frame: PinchFrame): void {
    const cam = this.mapper.getCamera();
    const vp = this.mapper.getViewport();
    const anchorVx = frame.centerX - vp.left;
    const anchorVy = frame.centerY - vp.top;

    // 1. Zoom around pinch midpoint
    const zoomed = this.mapper.computeZoomAround(
      anchorVx,
      anchorVy,
      Math.max(MIN_ZOOM, cam.zoom * frame.scaleFactor)
    );
    // 2. Apply midpoint pan delta
    const panned: CameraState = {
      scrollX: zoomed.scrollX - frame.panDeltaX / zoomed.zoom,
      scrollY: zoomed.scrollY - frame.panDeltaY / zoomed.zoom,
      zoom: zoomed.zoom,
    };

    this.mapper.setCamera(this.mapper.clampCamera(panned));
    this.staticDirty = true;
    this.liveDirty = true;
    this.emitCameraState();
    this.armControllerRef.current?.notifySupportActivity(-frame.panDeltaY);
    this.scheduleRender();
  }

  private handleWheel(ev: WheelEvent): void {
    if (ev.ctrlKey || ev.metaKey) {
      // Pinch/trackpad zoom around cursor
      const vp = this.mapper.getViewport();
      const vx = ev.clientX - vp.left;
      const vy = ev.clientY - vp.top;
      const factor = ev.deltaY < 0 ? 1.09 : 0.92;
      this.setZoom(this.mapper.getCamera().zoom * factor, vx, vy);
    } else {
      // Natural vertical/horizontal scroll
      this.panByViewportDelta(-ev.deltaX, -ev.deltaY, true);
    }
  }

  private emitCameraState(): void {
    const zoom = Math.round(this.mapper.getCamera().zoom * 100) / 100;
    if (zoom !== this.lastReportedZoom) {
      this.lastReportedZoom = zoom;
      this.cb.onZoomChange(zoom);
    }
    const idx = this.mapper.getCurrentPageIndex();
    const page = this.pages[idx];
    if (page && idx !== this.lastReportedPageIdx) {
      this.lastReportedPageIdx = idx;
      this.cb.onPageIndexChange(idx, page.id);
    }
  }

  // ---- Stroke Drawing ----

  private handleStrokeStart(ev: NormalizedPointerEvent): void {
    const hit = this.mapper.hitTestPage(ev.clientX, ev.clientY, true);
    if (!hit) return;

    const tool =
      this.settings.activeTool === 'pencil' || this.settings.activeTool === 'highlighter'
        ? this.settings.activeTool
        : 'pen';

    const width =
      tool === 'highlighter'
        ? this.settings.highlighterWidth
        : tool === 'pencil'
          ? Math.max(1.5, this.settings.width * 0.9)
          : this.settings.width;

    const point: StrokePoint = [hit.x, hit.y, ev.pressure, ev.timeStamp];
    this.liveStroke = {
      id: createId('st'),
      pageId: hit.pageId,
      type: 'stroke',
      tool,
      color: this.settings.color,
      width,
      opacity: 1,
      smoothing: this.settings.smoothing,
      points: [point],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    this.liveDirty = true;
    this.armControllerRef.current?.notifyWriting(ev.clientX, ev.clientY, false, ev.pressure);
    this.scheduleRender();
  }

  private handleStrokeMove(ev: NormalizedPointerEvent): void {
    if (!this.liveStroke) return;
    const pt = this.mapper.clientToPage(this.liveStroke.pageId, ev.clientX, ev.clientY);
    if (!pt) return;

    const pts = this.liveStroke.points;
    const prev = pts[pts.length - 1];
    // Skip duplicate sub-pixel points to keep vectors compact & silky smooth
    if (prev && Math.hypot(pt.x - prev[0], pt.y - prev[1]) < 0.5) {
      this.armControllerRef.current?.notifyWriting(ev.clientX, ev.clientY, false, ev.pressure);
      return;
    }

    pts.push([pt.x, pt.y, ev.pressure, ev.timeStamp]);
    this.liveDirty = true;
    this.armControllerRef.current?.notifyWriting(ev.clientX, ev.clientY, false, ev.pressure);
    this.scheduleRender();
  }

  private handleStrokeEnd(ev: NormalizedPointerEvent): void {
    this.armControllerRef.current?.notifyWritingEnd();
    if (!this.liveStroke) return;

    const stroke = this.liveStroke;
    this.liveStroke = null;
    this.liveDirty = true;

    const pt = this.mapper.clientToPage(stroke.pageId, ev.clientX, ev.clientY);
    if (pt) {
      const last = stroke.points[stroke.points.length - 1];
      if (!last || Math.hypot(pt.x - last[0], pt.y - last[1]) >= 0.4) {
        stroke.points.push([pt.x, pt.y, ev.pressure, ev.timeStamp]);
      }
    }

    if (stroke.points.length === 0) {
      this.scheduleRender();
      return;
    }

    stroke.bounds = computeStrokeBounds(stroke.points, stroke.width);
    stroke.updatedAt = Date.now();

    const page = this.pageById.get(stroke.pageId);
    if (page) {
      const cmd = createAddElementsCommand(page.id, [stroke], 'رسم مسار');
      // True O(1) incremental append: update data & draw straight into clean page cache
      page.elements = [...page.elements, stroke];
      page.updatedAt = Date.now();
      this.history.push(cmd);
      this.cb.onPageDirty(page);

      const entry = this.pageCaches.get(page.id);
      if (entry && !entry.dirty) {
        this.drawElementIntoPageCache(page.id, stroke);
      } else {
        this.invalidatePageCache(page.id);
      }
    }

    this.staticDirty = true;
    this.scheduleRender();
  }

  private handleStrokeCancel(): void {
    this.liveStroke = null;
    this.liveDirty = true;
    this.armControllerRef.current?.notifyWritingEnd();
    this.scheduleRender();
  }

  // ---- Eraser ----

  private handleEraseStart(ev: NormalizedPointerEvent): void {
    const hit = this.mapper.hitTestPage(ev.clientX, ev.clientY, true);
    if (!hit) return;

    this.activeErasePageId = hit.pageId;
    this.eraseBeforeSnapshot.clear();
    this.eraseRemovedIds.clear();
    this.eraseAddedMap.clear();
    this.eraserCursor = { x: ev.clientX, y: ev.clientY };
    this.applyEraserAt(hit.pageId, hit.x, hit.y);
    this.armControllerRef.current?.notifyWriting(ev.clientX, ev.clientY, false, ev.pressure);
    this.liveDirty = true;
    this.scheduleRender();
  }

  private handleEraseMove(ev: NormalizedPointerEvent): void {
    this.eraserCursor = { x: ev.clientX, y: ev.clientY };
    if (!this.activeErasePageId) return;
    const pt = this.mapper.clientToPage(this.activeErasePageId, ev.clientX, ev.clientY);
    if (!pt) return;
    this.applyEraserAt(this.activeErasePageId, pt.x, pt.y);
    this.armControllerRef.current?.notifyWriting(ev.clientX, ev.clientY, false, ev.pressure);
    this.liveDirty = true;
    this.scheduleRender();
  }

  private applyEraserAt(pageId: string, px: number, py: number): void {
    const page = this.pageById.get(pageId);
    if (!page) return;
    const radius = this.settings.eraserWidth / 2;
    let changed = false;

    const nextElements: CanvasElement[] = [];
    for (const el of page.elements) {
      if (this.settings.eraserMode === 'partial' && el.type === 'stroke') {
        if (hitTestStroke(el, px, py, radius)) {
          if (!this.eraseAddedMap.has(el.id)) {
            this.eraseBeforeSnapshot.set(el.id, el);
            this.eraseRemovedIds.add(el.id);
          } else {
            this.eraseAddedMap.delete(el.id);
          }
          const pieces = splitStrokeByEraser(el, px, py, radius, () => createId('st'));
          for (const piece of pieces) {
            this.eraseAddedMap.set(piece.id, piece);
            nextElements.push(piece);
          }
          changed = true;
          continue;
        }
      } else {
        if (hitTestElement(el, px, py, radius)) {
          if (!this.eraseAddedMap.has(el.id)) {
            this.eraseBeforeSnapshot.set(el.id, el);
            this.eraseRemovedIds.add(el.id);
          } else {
            this.eraseAddedMap.delete(el.id);
          }
          changed = true;
          continue;
        }
      }
      nextElements.push(el);
    }

    if (changed) {
      page.elements = nextElements;
      page.updatedAt = Date.now();
      this.invalidatePageCache(pageId);
      this.staticDirty = true;
    }
  }

  private handleEraseEnd(): void {
    this.armControllerRef.current?.notifyWritingEnd();
    const pageId = this.activeErasePageId;
    this.activeErasePageId = null;
    this.eraserCursor = null;

    if (pageId && this.eraseBeforeSnapshot.size > 0) {
      const before = Array.from(this.eraseBeforeSnapshot.values());
      const after = Array.from(this.eraseAddedMap.values());
      const cmd =
        after.length === 0
          ? createRemoveElementsCommand(pageId, before, 'مسح')
          : createReplaceElementsCommand(pageId, before, after, 'مسح جزئي');

      // Elements already updated in memory during drag — push command without double-applying
      this.history.push(cmd);
      const page = this.pageById.get(pageId);
      if (page) this.cb.onPageDirty(page);
    }

    this.eraseBeforeSnapshot.clear();
    this.eraseRemovedIds.clear();
    this.eraseAddedMap.clear();
    this.liveDirty = true;
    this.scheduleRender();
  }

  // ---- Shapes ----

  private handleShapeStart(ev: NormalizedPointerEvent): void {
    const hit = this.mapper.hitTestPage(ev.clientX, ev.clientY, true);
    if (!hit) return;

    this.liveShape = {
      id: createId('sh'),
      pageId: hit.pageId,
      type: 'shape',
      shapeKind: this.settings.shapeKind,
      color: this.settings.color,
      strokeWidth: Math.max(2, this.settings.width),
      fillColor: this.settings.shapeFilled ? this.settings.color : null,
      opacity: 1,
      x1: hit.x,
      y1: hit.y,
      x2: hit.x,
      y2: hit.y,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    this.armControllerRef.current?.notifyWriting(ev.clientX, ev.clientY, false, ev.pressure);
    this.liveDirty = true;
    this.scheduleRender();
  }

  private handleShapeMove(ev: NormalizedPointerEvent): void {
    if (!this.liveShape) return;
    const pt = this.mapper.clientToPage(this.liveShape.pageId, ev.clientX, ev.clientY);
    if (!pt) return;
    let x2 = pt.x;
    let y2 = pt.y;
    if (ev.shiftKey) {
      const dx = x2 - this.liveShape.x1;
      const dy = y2 - this.liveShape.y1;
      const size = Math.max(Math.abs(dx), Math.abs(dy));
      x2 = this.liveShape.x1 + Math.sign(dx || 1) * size;
      y2 = this.liveShape.y1 + Math.sign(dy || 1) * size;
    }
    this.liveShape.x2 = x2;
    this.liveShape.y2 = y2;
    this.armControllerRef.current?.notifyWriting(ev.clientX, ev.clientY, false, ev.pressure);
    this.liveDirty = true;
    this.scheduleRender();
  }

  private handleShapeEnd(): void {
    this.armControllerRef.current?.notifyWritingEnd();
    if (!this.liveShape) return;
    const shape = this.liveShape;
    this.liveShape = null;
    this.liveDirty = true;

    if (Math.hypot(shape.x2 - shape.x1, shape.y2 - shape.y1) >= 6) {
      shape.bounds = computeElementBounds(shape);
      const page = this.pageById.get(shape.pageId);
      if (page) {
        const cmd = createAddElementsCommand(shape.pageId, [shape], 'إضافة شكل');
        page.elements = [...page.elements, shape];
        page.updatedAt = Date.now();
        this.history.push(cmd);
        this.cb.onPageDirty(page);
        const entry = this.pageCaches.get(shape.pageId);
        if (entry && !entry.dirty) {
          this.drawElementIntoPageCache(shape.pageId, shape);
        } else {
          this.invalidatePageCache(shape.pageId);
        }
        this.staticDirty = true;
      }
    }
    this.scheduleRender();
  }

  // ---- Text ----

  private handleTextTap(ev: NormalizedPointerEvent): void {
    const hit = this.mapper.hitTestPage(ev.clientX, ev.clientY, true);
    if (!hit) return;
    const page = this.pageById.get(hit.pageId);
    if (!page) return;

    // Check if user clicked an existing text element to edit
    for (let i = page.elements.length - 1; i >= 0; i--) {
      const el = page.elements[i];
      if (el.type === 'text' && hitTestElement(el, hit.x, hit.y, 8)) {
        const vp = this.mapper.pageToClient(page.id, el.x, el.y);
        this.cb.onRequestTextEdit({
          pageId: page.id,
          elementId: el.id,
          pageX: el.x,
          pageY: el.y,
          clientX: vp?.x ?? ev.clientX,
          clientY: vp?.y ?? ev.clientY,
          initialText: el.text,
          color: el.color,
          fontSize: el.fontSize,
          direction: el.direction,
          fontFamily: el.fontFamily,
          width: el.width,
        });
        return;
      }
    }

    this.cb.onRequestTextEdit({
      pageId: page.id,
      elementId: null,
      pageX: hit.x,
      pageY: hit.y,
      clientX: ev.clientX,
      clientY: ev.clientY,
      initialText: '',
      color: this.settings.color,
      fontSize: 24,
      direction: 'rtl',
      fontFamily: 'arabic',
      width: 240,
    });
  }

  public commitTextElement(
    pageId: string,
    elementId: string | null,
    data: {
      text: string;
      x: number;
      y: number;
      width: number;
      height: number;
      fontSize: number;
      color: string;
      direction: 'rtl' | 'ltr';
      fontFamily: 'arabic' | 'math';
    }
  ): void {
    const page = this.pageById.get(pageId);
    if (!page) return;
    const trimmed = data.text.trim();

    if (elementId) {
      const existing = page.elements.find((e) => e.id === elementId);
      if (!existing) return;
      if (!trimmed) {
        this.commitCommand(createRemoveElementsCommand(pageId, [existing], 'حذف نص'));
      } else {
        const updated: TextElement = {
          ...(existing as TextElement),
          ...data,
          text: data.text,
          updatedAt: Date.now(),
        };
        updated.bounds = computeElementBounds(updated);
        this.commitCommand(createReplaceElementsCommand(pageId, [existing], [updated], 'تعديل نص'));
      }
    } else if (trimmed) {
      const el: TextElement = {
        id: createId('tx'),
        pageId,
        type: 'text',
        ...data,
        text: data.text,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      el.bounds = computeElementBounds(el);
      this.commitCommand(createAddElementsCommand(pageId, [el], 'إضافة نص'));
    }
    this.invalidatePageCache(pageId);
    this.staticDirty = true;
    this.scheduleRender();
  }

  // ---- Images ----

  public registerImageBitmap(assetId: string, blob: Blob): Promise<HTMLImageElement> {
    const existing = this.imageBitmaps.get(assetId);
    if (existing) return Promise.resolve(existing);

    const url = URL.createObjectURL(blob);
    this.imageUrls.set(assetId, url);
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        this.imageBitmaps.set(assetId, img);
        this.pageCaches.forEach((entry) => {
          entry.dirty = true;
        });
        this.staticDirty = true;
        this.scheduleRender();
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        this.imageUrls.delete(assetId);
        reject(new Error('تعذر فك تشفير الصورة'));
      };
      img.src = url;
    });
  }

  public getImageBitmap = (assetId: string): HTMLImageElement | null => {
    return this.imageBitmaps.get(assetId) ?? null;
  };

  public insertImageOnCurrentPage(
    assetId: string,
    naturalWidth: number,
    naturalHeight: number
  ): void {
    const pageIdx = this.mapper.getCurrentPageIndex();
    const page = this.pages[pageIdx] ?? this.pages[0];
    if (!page) return;

    const maxW = Math.min(page.size.width * 0.68, 460);
    const scale = Math.min(1, maxW / Math.max(1, naturalWidth));
    const width = Math.max(80, Math.round(naturalWidth * scale));
    const height = Math.max(60, Math.round(naturalHeight * scale));

    const el: ImageElement = {
      id: createId('im'),
      pageId: page.id,
      type: 'image',
      assetId,
      x: Math.round((page.size.width - width) / 2),
      y: Math.round(Math.min(page.size.height - height - 40, 140)),
      width,
      height,
      naturalWidth,
      naturalHeight,
      opacity: 1,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    el.bounds = computeElementBounds(el);

    this.commitCommand(createAddElementsCommand(page.id, [el], 'إدراج صورة'));
    this.invalidatePageCache(page.id);
    this.selectedPageId = page.id;
    this.selectedIds = new Set([el.id]);
    this.emitSelection();
    this.staticDirty = true;
    this.liveDirty = true;
    this.scheduleRender();
  }

  // ---- Selection Tool ----

  private handleSelectStart(ev: NormalizedPointerEvent): void {
    const hit = this.mapper.hitTestPage(ev.clientX, ev.clientY, true);
    if (!hit) return;

    // 1. Check resize handles or move inside current selection
    if (this.selectedPageId === hit.pageId && this.selectedIds.size > 0) {
      const selEls = this.getSelectedElements();
      const bounds = computeUnionBounds(selEls);
      if (bounds) {
        const handleRadius = 12 / this.mapper.getCamera().zoom;
        const pad = 6 / this.mapper.getCamera().zoom;
        const padded: Bounds = {
          minX: bounds.minX - pad,
          minY: bounds.minY - pad,
          maxX: bounds.maxX + pad,
          maxY: bounds.maxY + pad,
        };
        const handle = hitTestResizeHandle(padded, hit.x, hit.y, handleRadius);
        if (handle) {
          this.selectionModeActive = 'resize';
          this.activeResizeHandle = handle;
          this.dragStartBounds = bounds;
          this.dragOrigElements.clear();
          selEls.forEach((e) => this.dragOrigElements.set(e.id, e));
          this.selectionStart = { x: hit.x, y: hit.y };
          return;
        }
        if (pointInBounds(bounds, hit.x, hit.y, 10 / this.mapper.getCamera().zoom)) {
          this.selectionModeActive = 'move';
          this.dragOrigElements.clear();
          selEls.forEach((e) => this.dragOrigElements.set(e.id, e));
          this.selectionStart = { x: hit.x, y: hit.y };
          this.selectionCurrent = { x: hit.x, y: hit.y };
          return;
        }
      }
    }

    // 2. Otherwise check if clicking a single element directly
    const page = this.pageById.get(hit.pageId);
    if (page) {
      for (let i = page.elements.length - 1; i >= 0; i--) {
        const el = page.elements[i];
        if (hitTestElement(el, hit.x, hit.y, 8 / this.mapper.getCamera().zoom)) {
          this.selectedPageId = hit.pageId;
          this.selectedIds = new Set([el.id]);
          this.emitSelection();
          this.selectionModeActive = 'move';
          this.dragOrigElements.clear();
          this.dragOrigElements.set(el.id, el);
          this.selectionStart = { x: hit.x, y: hit.y };
          this.selectionCurrent = { x: hit.x, y: hit.y };
          this.liveDirty = true;
          this.scheduleRender();
          return;
        }
      }
    }

    // 3. Start new marquee or lasso selection
    this.selectedPageId = hit.pageId;
    this.selectedIds.clear();
    this.emitSelection();
    this.selectionStart = { x: hit.x, y: hit.y };
    this.selectionCurrent = { x: hit.x, y: hit.y };
    this.lassoPoints = [{ x: hit.x, y: hit.y }];
    this.selectionModeActive = this.settings.selectionMode === 'lasso' ? 'lasso' : 'marquee';
    this.liveDirty = true;
    this.scheduleRender();
  }

  private handleSelectMove(ev: NormalizedPointerEvent): void {
    if (!this.selectedPageId || !this.selectionStart) return;
    const pt = this.mapper.clientToPage(this.selectedPageId, ev.clientX, ev.clientY);
    if (!pt) return;
    this.selectionCurrent = pt;

    if (this.selectionModeActive === 'lasso') {
      this.lassoPoints.push(pt);
    } else if (this.selectionModeActive === 'move') {
      const dx = pt.x - this.selectionStart.x;
      const dy = pt.y - this.selectionStart.y;
      const page = this.pageById.get(this.selectedPageId);
      if (page) {
        page.elements = page.elements.map((el) => {
          const orig = this.dragOrigElements.get(el.id);
          return orig ? translateElement(orig, dx, dy) : el;
        });
        this.invalidatePageCache(page.id);
        this.staticDirty = true;
      }
    } else if (
      this.selectionModeActive === 'resize' &&
      this.activeResizeHandle &&
      this.dragStartBounds
    ) {
      const nextBounds = computeResizedBounds(
        this.dragStartBounds,
        this.activeResizeHandle,
        pt.x,
        pt.y
      );
      const page = this.pageById.get(this.selectedPageId);
      if (page) {
        page.elements = page.elements.map((el) => {
          const orig = this.dragOrigElements.get(el.id);
          return orig ? scaleElementFromBounds(orig, this.dragStartBounds!, nextBounds) : el;
        });
        this.invalidatePageCache(page.id);
        this.staticDirty = true;
      }
    }

    this.liveDirty = true;
    this.scheduleRender();
  }

  private handleSelectEnd(): void {
    const pageId = this.selectedPageId;
    const page = pageId ? this.pageById.get(pageId) : undefined;

    if (page && this.selectionModeActive === 'marquee' && this.selectionStart && this.selectionCurrent) {
      const ids = selectElementsInRect(page.elements, {
        minX: this.selectionStart.x,
        minY: this.selectionStart.y,
        maxX: this.selectionCurrent.x,
        maxY: this.selectionCurrent.y,
      });
      this.selectedIds = new Set(ids);
      this.emitSelection();
    } else if (page && this.selectionModeActive === 'lasso' && this.lassoPoints.length >= 3) {
      const ids = selectElementsInLasso(page.elements, this.lassoPoints);
      this.selectedIds = new Set(ids);
      this.emitSelection();
    } else if (
      page &&
      (this.selectionModeActive === 'move' || this.selectionModeActive === 'resize') &&
      this.dragOrigElements.size > 0
    ) {
      const before = Array.from(this.dragOrigElements.values());
      const after = page.elements.filter((el) => this.dragOrigElements.has(el.id));
      const changed = this.selectionStart && this.selectionCurrent
        ? Math.hypot(
            this.selectionCurrent.x - this.selectionStart.x,
            this.selectionCurrent.y - this.selectionStart.y
          ) > 1.5
        : true;
      if (changed) {
        this.history.push(
          createReplaceElementsCommand(
            page.id,
            before,
            after,
            this.selectionModeActive === 'move' ? 'تحريك' : 'تحجيم'
          )
        );
        page.updatedAt = Date.now();
        this.cb.onPageDirty(page);
      }
    }

    this.selectionModeActive = 'none';
    this.selectionStart = null;
    this.selectionCurrent = null;
    this.lassoPoints = [];
    this.dragOrigElements.clear();
    this.dragStartBounds = null;
    this.activeResizeHandle = null;
    this.liveDirty = true;
    this.scheduleRender();
  }

  public getSelectedElements(): CanvasElement[] {
    if (!this.selectedPageId || this.selectedIds.size === 0) return [];
    const page = this.pageById.get(this.selectedPageId);
    if (!page) return [];
    return page.elements.filter((el) => this.selectedIds.has(el.id));
  }

  public clearSelection(): void {
    this.selectedPageId = null;
    this.selectedIds.clear();
    this.emitSelection();
    this.liveDirty = true;
    this.scheduleRender();
  }

  public deleteSelection(): void {
    if (!this.selectedPageId || this.selectedIds.size === 0) return;
    const selected = this.getSelectedElements();
    if (selected.length === 0) return;
    const pageId = this.selectedPageId;
    this.commitCommand(createRemoveElementsCommand(pageId, selected, 'حذف المحدد'));
    this.clearSelection();
    this.invalidatePageCache(pageId);
    this.staticDirty = true;
    this.scheduleRender();
  }

  public duplicateSelection(): void {
    if (!this.selectedPageId || this.selectedIds.size === 0) return;
    const selected = this.getSelectedElements();
    if (selected.length === 0) return;
    const pageId = this.selectedPageId;
    const clones = selected.map((el) => cloneElementWithOffset(el, 24, 24, createId(el.type.slice(0, 2))));
    this.commitCommand(createAddElementsCommand(pageId, clones, 'نسخ المحدد'));
    this.selectedIds = new Set(clones.map((c) => c.id));
    this.emitSelection();
    this.invalidatePageCache(pageId);
    this.staticDirty = true;
    this.liveDirty = true;
    this.scheduleRender();
  }

  private emitSelection(): void {
    this.cb.onSelectionChange({
      pageId: this.selectedPageId,
      ids: Array.from(this.selectedIds),
    });
  }

  // ---- History ----

  private getElementsForPage = (pageId: string): CanvasElement[] => {
    return this.pageById.get(pageId)?.elements ?? [];
  };

  private setElementsForPage = (pageId: string, next: CanvasElement[]): void => {
    const page = this.pageById.get(pageId);
    if (!page) return;
    page.elements = next;
    page.updatedAt = Date.now();
    this.invalidatePageCache(pageId);
    this.cb.onPageDirty(page);
    this.staticDirty = true;
    this.liveDirty = true;
    this.scheduleRender();
  };

  private commitCommand(cmd: ReturnType<typeof createAddElementsCommand>): void {
    cmd.redo(this.getElementsForPage, this.setElementsForPage);
    this.history.push(cmd);
  }

  public undo(): void {
    const pageId = this.history.undo(this.getElementsForPage, this.setElementsForPage);
    if (pageId) {
      this.clearSelection();
      this.invalidatePageCache(pageId);
      this.staticDirty = true;
      this.scheduleRender();
    }
  }

  public redo(): void {
    const pageId = this.history.redo(this.getElementsForPage, this.setElementsForPage);
    if (pageId) {
      this.clearSelection();
      this.invalidatePageCache(pageId);
      this.staticDirty = true;
      this.scheduleRender();
    }
  }

  public getHistorySnapshot(): HistorySnapshot {
    return this.history.getSnapshot();
  }

  // ---- Caching & Virtualized Rendering ----

  private invalidatePageCache(pageId: string): void {
    const entry = this.pageCaches.get(pageId);
    if (entry) entry.dirty = true;
  }

  private drawElementIntoPageCache(pageId: string, el: CanvasElement): void {
    const entry = this.pageCaches.get(pageId);
    if (!entry || entry.dirty) {
      this.invalidatePageCache(pageId);
      return;
    }
    const ctx = entry.canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(entry.dpr, entry.dpr);
    renderElement(ctx, el, this.getImageBitmap);
    ctx.restore();
    entry.lastUsedAt = performance.now();
  }

  private ensurePageCache(page: Page, cacheDpr: number): PageCacheEntry {
    let entry = this.pageCaches.get(page.id);
    const targetW = Math.round(page.size.width * cacheDpr);
    const targetH = Math.round(page.size.height * cacheDpr);

    if (!entry) {
      // Evict oldest unused cache entry if exceeding memory cap
      if (this.pageCaches.size >= MAX_CACHED_PAGES) {
        let oldestKey: string | null = null;
        let oldestTime = Infinity;
        for (const [k, v] of this.pageCaches.entries()) {
          if (v.lastUsedAt < oldestTime) {
            oldestTime = v.lastUsedAt;
            oldestKey = k;
          }
        }
        if (oldestKey) this.pageCaches.delete(oldestKey);
      }

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      entry = { canvas, dpr: cacheDpr, dirty: true, lastUsedAt: performance.now() };
      this.pageCaches.set(page.id, entry);
    }

    if (entry.canvas.width !== targetW || entry.canvas.height !== targetH || entry.dpr !== cacheDpr) {
      entry.canvas.width = targetW;
      entry.canvas.height = targetH;
      entry.dpr = cacheDpr;
      entry.dirty = true;
    }

    if (entry.dirty) {
      const ctx = entry.canvas.getContext('2d');
      if (ctx) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, targetW, targetH);
        ctx.scale(cacheDpr, cacheDpr);
        renderPaperBackground(ctx, page, { transparent: false, showShadow: false });
        for (const el of page.elements) {
          renderElement(ctx, el, this.getImageBitmap);
        }
        ctx.restore();
      }
      entry.dirty = false;
    }

    entry.lastUsedAt = performance.now();
    return entry;
  }

  private scheduleRender(): void {
    if (this.rafId === null) {
      this.rafId = requestAnimationFrame(this.renderFrame);
    }
  }

  private renderFrame = (now: number): void => {
    this.rafId = null;

    if (this.lastFrameTimestamp > 0 && this.cb.onPerfFpsSample) {
      const dt = now - this.lastFrameTimestamp;
      if (dt > 0 && dt < 500) {
        this.frameTimes.push(dt);
        if (this.frameTimes.length >= 24) {
          const avgDt = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
          this.frameTimes.length = 0;
          this.cb.onPerfFpsSample(Math.round(1000 / avgDt));
        }
      }
    }
    this.lastFrameTimestamp = now;

    if (this.staticDirty) {
      this.renderStaticLayer();
      this.staticDirty = false;
    }
    if (this.liveDirty) {
      this.renderLiveLayer();
      this.liveDirty = false;
    }
  };

  private renderStaticLayer(): void {
    const ctx = this.staticCtx;
    const vp = this.mapper.getViewport();
    const cam = this.mapper.getCamera();

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // Desk background
    ctx.fillStyle = '#e9e1dc';
    ctx.fillRect(0, 0, vp.width, vp.height);

    // Only render pages intersecting the viewport (virtualization)
    const visible = this.mapper.getVisiblePages(this.settings.performanceMode === 'fast' ? 0 : 180);
    const cacheDpr = Math.min(this.dpr, cam.zoom > 1.35 ? 2 : Math.max(1, this.dpr));

    for (const layout of visible) {
      const page = this.pageById.get(layout.pageId);
      if (!page) continue;

      const entry = this.ensurePageCache(page, cacheDpr);
      const topLeft = this.mapper.docToViewport(layout.leftX, layout.topY);
      const drawW = layout.width * cam.zoom;
      const drawH = layout.height * cam.zoom;

      // Soft page shadow
      ctx.save();
      ctx.fillStyle = 'rgba(55, 27, 42, 0.13)';
      ctx.fillRect(topLeft.x + 2, topLeft.y + 5, drawW, drawH);
      ctx.restore();

      ctx.drawImage(entry.canvas, topLeft.x, topLeft.y, drawW, drawH);
    }

    ctx.restore();
  }

  private renderLiveLayer(): void {
    const ctx = this.liveCtx;
    const vp = this.mapper.getViewport();
    const cam = this.mapper.getCamera();

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, vp.width, vp.height);

    // Prevent double-mutating page cache when dragging highlighter or thick ink live
    if (this.liveStroke) {
      const layout = this.mapper.getLayout(this.liveStroke.pageId);
      if (layout) {
        const origin = this.mapper.docToViewport(layout.leftX, layout.topY);
        ctx.save();
        ctx.translate(origin.x, origin.y);
        ctx.scale(cam.zoom, cam.zoom);
        renderStroke(ctx, this.liveStroke, true);
        ctx.restore();
      }
    }

    // Live shape preview
    if (this.liveShape) {
      const layout = this.mapper.getLayout(this.liveShape.pageId);
      if (layout) {
        const origin = this.mapper.docToViewport(layout.leftX, layout.topY);
        ctx.save();
        ctx.translate(origin.x, origin.y);
        ctx.scale(cam.zoom, cam.zoom);
        renderShape(ctx, this.liveShape);
        ctx.restore();
      }
    }

    // Selection bounding box & marquee/lasso
    const accent = this.settings.accentTheme === 'purple' ? '#7f5af0' : '#b51e3f';
    if (this.selectedPageId) {
      const layout = this.mapper.getLayout(this.selectedPageId);
      if (layout) {
        const origin = this.mapper.docToViewport(layout.leftX, layout.topY);
        ctx.save();
        ctx.translate(origin.x, origin.y);
        ctx.scale(cam.zoom, cam.zoom);

        if (this.selectionModeActive === 'marquee' && this.selectionStart && this.selectionCurrent) {
          const x = Math.min(this.selectionStart.x, this.selectionCurrent.x);
          const y = Math.min(this.selectionStart.y, this.selectionCurrent.y);
          const w = Math.abs(this.selectionCurrent.x - this.selectionStart.x);
          const h = Math.abs(this.selectionCurrent.y - this.selectionStart.y);
          ctx.fillStyle = 'rgba(201, 93, 70, 0.1)';
          ctx.fillRect(x, y, w, h);
          ctx.strokeStyle = accent;
          ctx.lineWidth = 1.5 / cam.zoom;
          ctx.setLineDash([5 / cam.zoom, 4 / cam.zoom]);
          ctx.strokeRect(x, y, w, h);
          ctx.setLineDash([]);
        } else if (this.selectionModeActive === 'lasso' && this.lassoPoints.length > 1) {
          ctx.beginPath();
          ctx.moveTo(this.lassoPoints[0].x, this.lassoPoints[0].y);
          for (let i = 1; i < this.lassoPoints.length; i++) {
            ctx.lineTo(this.lassoPoints[i].x, this.lassoPoints[i].y);
          }
          ctx.closePath();
          ctx.fillStyle = 'rgba(201, 93, 70, 0.1)';
          ctx.fill();
          ctx.strokeStyle = accent;
          ctx.lineWidth = 1.5 / cam.zoom;
          ctx.setLineDash([5 / cam.zoom, 4 / cam.zoom]);
          ctx.stroke();
          ctx.setLineDash([]);
        } else if (this.selectedIds.size > 0) {
          const bounds = computeUnionBounds(this.getSelectedElements());
          if (bounds) {
            drawSelectionOverlay(ctx, bounds, cam.zoom, accent);
          }
        }
        ctx.restore();
      }
    }

    // Eraser circle indicator in viewport space
    if (this.eraserCursor) {
      const vpPt = this.mapper.clientToViewport(this.eraserCursor.x, this.eraserCursor.y);
      const r = (this.settings.eraserWidth / 2) * cam.zoom;
      ctx.save();
      ctx.beginPath();
      ctx.arc(vpPt.x, vpPt.y, r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(232, 138, 150, 0.18)';
      ctx.fill();
      ctx.strokeStyle = '#c83e3b';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }

  public getDebugSnapshot() {
    const cam = this.mapper.getCamera();
    return {
      inputState: this.input.getState(),
      camera: cam,
      dpr: this.dpr,
      pageCount: this.pages.length,
      cachedPages: this.pageCaches.size,
      totalElements: this.pages.reduce((sum, p) => sum + p.elements.length, 0),
      history: this.history.getSnapshot(),
      selectedCount: this.selectedIds.size,
      lastTip: this.armControllerRef.current?.getLastRenderedTip() ?? null,
      lastTouchScrollY: this.lastTouchScrollY,
    };
  }

  public destroy(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.resizeObserver?.disconnect();
    this.input.detach();
    this.pageCaches.clear();
    this.imageUrls.forEach((url) => URL.revokeObjectURL(url));
    this.imageUrls.clear();
    this.imageBitmaps.clear();
  }
}
