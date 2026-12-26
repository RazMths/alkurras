import { Bounds, CanvasElement, StrokeElement, StrokePoint } from '../types';
import { boundsIntersect, computeElementBounds, computeStrokeBounds, ensureBounds } from './StrokeRenderer';

export type ResizeHandle = 'nw' | 'ne' | 'sw' | 'se' | null;

export interface SelectionPoint {
  x: number;
  y: number;
}

export function pointInPolygon(x: number, y: number, polygon: SelectionPoint[]): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;

    const intersect =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function computeUnionBounds(elements: CanvasElement[]): Bounds | null {
  if (elements.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of elements) {
    const b = ensureBounds(el);
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  return { minX, minY, maxX, maxY };
}

export function selectElementsInRect(elements: CanvasElement[], rect: Bounds): string[] {
  const norm: Bounds = {
    minX: Math.min(rect.minX, rect.maxX),
    minY: Math.min(rect.minY, rect.maxY),
    maxX: Math.max(rect.minX, rect.maxX),
    maxY: Math.max(rect.minY, rect.maxY),
  };
  const selected: string[] = [];
  for (const el of elements) {
    const b = ensureBounds(el);
    if (boundsIntersect(b, norm)) {
      selected.push(el.id);
    }
  }
  return selected;
}

export function selectElementsInLasso(elements: CanvasElement[], polygon: SelectionPoint[]): string[] {
  if (polygon.length < 3) return [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of polygon) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const polyBounds: Bounds = { minX, minY, maxX, maxY };

  const selected: string[] = [];
  for (const el of elements) {
    const b = ensureBounds(el);
    if (!boundsIntersect(b, polyBounds)) continue;
    if (el.type === 'stroke') {
      // Any sample point inside lasso selects stroke
      const step = Math.max(1, Math.floor(el.points.length / 20));
      let hit = false;
      for (let i = 0; i < el.points.length; i += step) {
        if (pointInPolygon(el.points[i][0], el.points[i][1], polygon)) {
          hit = true;
          break;
        }
      }
      if (!hit && el.points.length > 0) {
        const last = el.points[el.points.length - 1];
        hit = pointInPolygon(last[0], last[1], polygon);
      }
      if (hit) selected.push(el.id);
    } else {
      const cx = (b.minX + b.maxX) / 2;
      const cy = (b.minY + b.maxY) / 2;
      if (
        pointInPolygon(cx, cy, polygon) ||
        pointInPolygon(b.minX, b.minY, polygon) ||
        pointInPolygon(b.maxX, b.maxY, polygon)
      ) {
        selected.push(el.id);
      }
    }
  }
  return selected;
}

export function hitTestResizeHandle(
  bounds: Bounds,
  x: number,
  y: number,
  handleRadius = 10
): ResizeHandle {
  const handles: Array<{ id: Exclude<ResizeHandle, null>; hx: number; hy: number }> = [
    { id: 'nw', hx: bounds.minX, hy: bounds.minY },
    { id: 'ne', hx: bounds.maxX, hy: bounds.minY },
    { id: 'sw', hx: bounds.minX, hy: bounds.maxY },
    { id: 'se', hx: bounds.maxX, hy: bounds.maxY },
  ];
  const rSq = handleRadius * handleRadius;
  for (const h of handles) {
    const dx = x - h.hx;
    const dy = y - h.hy;
    if (dx * dx + dy * dy <= rSq) {
      return h.id;
    }
  }
  return null;
}

export function pointInBounds(bounds: Bounds, x: number, y: number, pad = 6): boolean {
  return (
    x >= bounds.minX - pad &&
    x <= bounds.maxX + pad &&
    y >= bounds.minY - pad &&
    y <= bounds.maxY + pad
  );
}

export function cloneElementWithOffset(
  el: CanvasElement,
  dx: number,
  dy: number,
  newId: string
): CanvasElement {
  const now = Date.now();
  if (el.type === 'stroke') {
    const pts: StrokePoint[] = el.points.map(([x, y, p, t]) => [x + dx, y + dy, p, t]);
    return {
      ...el,
      id: newId,
      points: pts,
      bounds: computeStrokeBounds(pts, el.width),
      createdAt: now,
      updatedAt: now,
    };
  }
  if (el.type === 'shape') {
    const next = {
      ...el,
      id: newId,
      x1: el.x1 + dx,
      y1: el.y1 + dy,
      x2: el.x2 + dx,
      y2: el.y2 + dy,
      createdAt: now,
      updatedAt: now,
    };
    next.bounds = computeElementBounds(next);
    return next;
  }
  if (el.type === 'text') {
    const next = {
      ...el,
      id: newId,
      x: el.x + dx,
      y: el.y + dy,
      createdAt: now,
      updatedAt: now,
    };
    next.bounds = computeElementBounds(next);
    return next;
  }
  const next = {
    ...el,
    id: newId,
    x: el.x + dx,
    y: el.y + dy,
    createdAt: now,
    updatedAt: now,
  };
  next.bounds = computeElementBounds(next);
  return next;
}

export function translateElement(el: CanvasElement, dx: number, dy: number): CanvasElement {
  const now = Date.now();
  if (el.type === 'stroke') {
    const pts: StrokePoint[] = el.points.map(([x, y, p, t]) => [x + dx, y + dy, p, t]);
    return {
      ...el,
      points: pts,
      bounds: computeStrokeBounds(pts, el.width),
      updatedAt: now,
    };
  }
  if (el.type === 'shape') {
    const next = { ...el, x1: el.x1 + dx, y1: el.y1 + dy, x2: el.x2 + dx, y2: el.y2 + dy, updatedAt: now };
    next.bounds = computeElementBounds(next);
    return next;
  }
  if (el.type === 'text') {
    const next = { ...el, x: el.x + dx, y: el.y + dy, updatedAt: now };
    next.bounds = computeElementBounds(next);
    return next;
  }
  const next = { ...el, x: el.x + dx, y: el.y + dy, updatedAt: now };
  next.bounds = computeElementBounds(next);
  return next;
}

/**
 * Scales an element from an original bounding box to a new bounding box.
 */
export function scaleElementFromBounds(
  el: CanvasElement,
  fromBounds: Bounds,
  toBounds: Bounds
): CanvasElement {
  const fromW = Math.max(10, fromBounds.maxX - fromBounds.minX);
  const fromH = Math.max(10, fromBounds.maxY - fromBounds.minY);
  const toW = Math.max(14, toBounds.maxX - toBounds.minX);
  const toH = Math.max(14, toBounds.maxY - toBounds.minY);
  const sx = toW / fromW;
  const sy = toH / fromH;
  const avgScale = (sx + sy) / 2;
  const now = Date.now();

  const mapX = (x: number) => toBounds.minX + (x - fromBounds.minX) * sx;
  const mapY = (y: number) => toBounds.minY + (y - fromBounds.minY) * sy;

  if (el.type === 'stroke') {
    const pts: StrokePoint[] = el.points.map(([x, y, p, t]) => [mapX(x), mapY(y), p, t]);
    const width = Math.max(1, el.width * avgScale);
    const next: StrokeElement = {
      ...el,
      points: pts,
      width,
      bounds: computeStrokeBounds(pts, width),
      updatedAt: now,
    };
    return next;
  }
  if (el.type === 'shape') {
    const next = {
      ...el,
      x1: mapX(el.x1),
      y1: mapY(el.y1),
      x2: mapX(el.x2),
      y2: mapY(el.y2),
      updatedAt: now,
    };
    next.bounds = computeElementBounds(next);
    return next;
  }
  if (el.type === 'text') {
    const next = {
      ...el,
      x: mapX(el.x),
      y: mapY(el.y),
      width: Math.max(40, el.width * sx),
      height: Math.max(24, el.height * sy),
      fontSize: Math.max(12, Math.min(96, el.fontSize * avgScale)),
      updatedAt: now,
    };
    next.bounds = computeElementBounds(next);
    return next;
  }
  const next = {
    ...el,
    x: mapX(el.x),
    y: mapY(el.y),
    width: Math.max(24, el.width * sx),
    height: Math.max(24, el.height * sy),
    updatedAt: now,
  };
  next.bounds = computeElementBounds(next);
  return next;
}

export function computeResizedBounds(
  orig: Bounds,
  handle: Exclude<ResizeHandle, null>,
  targetX: number,
  targetY: number,
  minSize = 20
): Bounds {
  let { minX, minY, maxX, maxY } = orig;
  if (handle === 'nw' || handle === 'sw') {
    minX = Math.min(targetX, maxX - minSize);
  }
  if (handle === 'ne' || handle === 'se') {
    maxX = Math.max(targetX, minX + minSize);
  }
  if (handle === 'nw' || handle === 'ne') {
    minY = Math.min(targetY, maxY - minSize);
  }
  if (handle === 'sw' || handle === 'se') {
    maxY = Math.max(targetY, minY + minSize);
  }
  return { minX, minY, maxX, maxY };
}

export function drawSelectionOverlay(
  ctx: CanvasRenderingContext2D,
  bounds: Bounds,
  zoom: number,
  accentColor = '#c95d46'
): void {
  const pad = 6 / zoom;
  const x = bounds.minX - pad;
  const y = bounds.minY - pad;
  const w = bounds.maxX - bounds.minX + pad * 2;
  const h = bounds.maxY - bounds.minY + pad * 2;

  ctx.save();
  ctx.fillStyle = 'rgba(201, 93, 70, 0.05)';
  ctx.fillRect(x, y, w, h);

  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 1.6 / zoom;
  ctx.setLineDash([6 / zoom, 4 / zoom]);
  ctx.strokeRect(x, y, w, h);
  ctx.setLineDash([]);

  const handleR = 5.5 / zoom;
  const corners = [
    [bounds.minX - pad, bounds.minY - pad],
    [bounds.maxX + pad, bounds.minY - pad],
    [bounds.minX - pad, bounds.maxY + pad],
    [bounds.maxX + pad, bounds.maxY + pad],
  ];
  for (const [cx, cy] of corners) {
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 2 / zoom;
    ctx.beginPath();
    ctx.arc(cx, cy, handleR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}
