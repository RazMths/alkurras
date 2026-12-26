import { CameraState, Page, PageLayout, PAGE_GAP } from '../types';

export interface ViewportRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Point2D {
  x: number;
  y: number;
}

export interface PagePoint {
  pageId: string;
  pageIndex: number;
  x: number;
  y: number;
  layout: PageLayout;
}

export const MIN_ZOOM = 0.4;
export const MAX_ZOOM = 3.5;

export function clampZoom(zoom: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
}

/**
 * Computes vertical continuous layout for all pages in document space.
 * Horizontal center of every page is docX = 0.
 */
export function computePageLayouts(pages: Page[]): PageLayout[] {
  const layouts: PageLayout[] = [];
  let cursorY = 0;
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    layouts.push({
      pageId: page.id,
      index: i,
      topY: cursorY,
      leftX: -page.size.width / 2,
      width: page.size.width,
      height: page.size.height,
    });
    cursorY += page.size.height + PAGE_GAP;
  }
  return layouts;
}

export function getTotalDocumentHeight(layouts: PageLayout[]): number {
  if (layouts.length === 0) return 0;
  const last = layouts[layouts.length - 1];
  return last.topY + last.height;
}

/**
 * Single source of truth for coordinate transforms between:
 * - screen/client coordinates (PointerEvent.clientX / clientY)
 * - viewport coordinates (canvas CSS px relative to canvas stage)
 * - document coordinates (continuous vertical world space)
 * - page-local coordinates (vector element storage space)
 */
export class CoordinateMapper {
  private viewport: ViewportRect;
  private camera: CameraState;
  private layouts: PageLayout[] = [];
  private layoutById = new Map<string, PageLayout>();

  constructor(viewport: ViewportRect, camera: CameraState) {
    this.viewport = { ...viewport };
    this.camera = { ...camera };
  }

  setViewport(viewport: ViewportRect): void {
    this.viewport = { ...viewport };
  }

  getViewport(): ViewportRect {
    return { ...this.viewport };
  }

  setCamera(camera: CameraState): void {
    this.camera = {
      scrollX: camera.scrollX,
      scrollY: camera.scrollY,
      zoom: clampZoom(camera.zoom),
    };
  }

  getCamera(): CameraState {
    return { ...this.camera };
  }

  setLayouts(layouts: PageLayout[]): void {
    this.layouts = layouts;
    this.layoutById.clear();
    for (const l of layouts) {
      this.layoutById.set(l.pageId, l);
    }
  }

  getLayouts(): PageLayout[] {
    return this.layouts;
  }

  getLayout(pageId: string): PageLayout | undefined {
    return this.layoutById.get(pageId);
  }

  clientToViewport(clientX: number, clientY: number): Point2D {
    return {
      x: clientX - this.viewport.left,
      y: clientY - this.viewport.top,
    };
  }

  viewportToClient(vx: number, vy: number): Point2D {
    return {
      x: vx + this.viewport.left,
      y: vy + this.viewport.top,
    };
  }

  viewportToDoc(vx: number, vy: number): Point2D {
    const { width } = this.viewport;
    const { scrollX, scrollY, zoom } = this.camera;
    return {
      x: scrollX + (vx - width / 2) / zoom,
      y: scrollY + vy / zoom,
    };
  }

  docToViewport(docX: number, docY: number): Point2D {
    const { width } = this.viewport;
    const { scrollX, scrollY, zoom } = this.camera;
    return {
      x: width / 2 + (docX - scrollX) * zoom,
      y: (docY - scrollY) * zoom,
    };
  }

  clientToDoc(clientX: number, clientY: number): Point2D {
    const vp = this.clientToViewport(clientX, clientY);
    return this.viewportToDoc(vp.x, vp.y);
  }

  docToClient(docX: number, docY: number): Point2D {
    const vp = this.docToViewport(docX, docY);
    return this.viewportToClient(vp.x, vp.y);
  }

  pageToViewport(pageId: string, px: number, py: number): Point2D | null {
    const layout = this.layoutById.get(pageId);
    if (!layout) return null;
    return this.docToViewport(layout.leftX + px, layout.topY + py);
  }

  pageToClient(pageId: string, px: number, py: number): Point2D | null {
    const vp = this.pageToViewport(pageId, px, py);
    if (!vp) return null;
    return this.viewportToClient(vp.x, vp.y);
  }

  clientToPage(pageId: string, clientX: number, clientY: number): Point2D | null {
    const layout = this.layoutById.get(pageId);
    if (!layout) return null;
    const doc = this.clientToDoc(clientX, clientY);
    return {
      x: doc.x - layout.leftX,
      y: doc.y - layout.topY,
    };
  }

  /**
   * Finds the page under the given client point.
   * If between pages or slightly outside, returns nearest page when allowNearest=true.
   */
  hitTestPage(clientX: number, clientY: number, allowNearest = false): PagePoint | null {
    if (this.layouts.length === 0) return null;
    const doc = this.clientToDoc(clientX, clientY);

    for (const layout of this.layouts) {
      if (
        doc.y >= layout.topY &&
        doc.y <= layout.topY + layout.height &&
        doc.x >= layout.leftX &&
        doc.x <= layout.leftX + layout.width
      ) {
        return {
          pageId: layout.pageId,
          pageIndex: layout.index,
          x: doc.x - layout.leftX,
          y: doc.y - layout.topY,
          layout,
        };
      }
    }

    if (!allowNearest) return null;

    let best = this.layouts[0];
    let bestDist = Infinity;
    for (const layout of this.layouts) {
      const cy = layout.topY + layout.height / 2;
      const dist = Math.abs(doc.y - cy);
      if (dist < bestDist) {
        bestDist = dist;
        best = layout;
      }
    }

    return {
      pageId: best.pageId,
      pageIndex: best.index,
      x: Math.max(0, Math.min(best.width, doc.x - best.leftX)),
      y: Math.max(0, Math.min(best.height, doc.y - best.topY)),
      layout: best,
    };
  }

  /**
   * Returns only pages that intersect the current viewport (plus overscan in CSS px).
   * Used for virtualized rendering so huge notebooks never allocate giant canvases.
   */
  getVisiblePages(overscanPx = 300): PageLayout[] {
    if (this.layouts.length === 0) return [];
    const { height } = this.viewport;
    const { scrollY, zoom } = this.camera;
    const minDocY = scrollY - overscanPx / zoom;
    const maxDocY = scrollY + (height + overscanPx) / zoom;

    const visible: PageLayout[] = [];
    for (const layout of this.layouts) {
      const bottomY = layout.topY + layout.height;
      if (bottomY >= minDocY && layout.topY <= maxDocY) {
        visible.push(layout);
      }
    }
    return visible;
  }

  /**
   * Returns index of the page occupying the largest portion of the viewport center.
   */
  getCurrentPageIndex(): number {
    if (this.layouts.length === 0) return 0;
    const centerDocY = this.camera.scrollY + (this.viewport.height * 0.42) / this.camera.zoom;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (const layout of this.layouts) {
      if (centerDocY >= layout.topY && centerDocY <= layout.topY + layout.height) {
        return layout.index;
      }
      const cy = layout.topY + layout.height / 2;
      const dist = Math.abs(centerDocY - cy);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = layout.index;
      }
    }
    return bestIdx;
  }

  /**
   * Computes a new camera state zoomed around the viewport anchor (vx, vy)
   * such that the document point under (vx, vy) stays fixed.
   */
  computeZoomAround(vx: number, vy: number, targetZoom: number): CameraState {
    const nextZoom = clampZoom(targetZoom);
    const docAnchor = this.viewportToDoc(vx, vy);
    const { width } = this.viewport;
    return {
      scrollX: docAnchor.x - (vx - width / 2) / nextZoom,
      scrollY: docAnchor.y - vy / nextZoom,
      zoom: nextZoom,
    };
  }

  /**
   * Computes clamped camera bounds so users cannot scroll completely off the notebook.
   */
  clampCamera(camera: CameraState, topPadPx = 110, bottomPadPx = 160): CameraState {
    const zoom = clampZoom(camera.zoom);
    const totalH = getTotalDocumentHeight(this.layouts);
    const maxPageW = this.layouts.reduce((acc, l) => Math.max(acc, l.width), 794);

    const minScrollY = -topPadPx / zoom;
    const maxScrollY = Math.max(minScrollY, totalH - (this.viewport.height - bottomPadPx) / zoom);

    const halfOverflowX = Math.max(120, (maxPageW * 0.65));
    const minScrollX = -halfOverflowX;
    const maxScrollX = halfOverflowX;

    return {
      scrollX: Math.max(minScrollX, Math.min(maxScrollX, camera.scrollX)),
      scrollY: Math.max(minScrollY, Math.min(maxScrollY, camera.scrollY)),
      zoom,
    };
  }

  /**
   * Computes a comfortable fit-to-width zoom for the current viewport.
   */
  computeFitZoom(pageWidth = 794, horizontalPaddingPx = 32): number {
    const available = Math.max(200, this.viewport.width - horizontalPaddingPx * 2);
    return clampZoom(Math.min(1.15, available / pageWidth));
  }
}
