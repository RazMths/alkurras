import getStroke from 'perfect-freehand';
import {
  Bounds,
  CanvasElement,
  ImageElement,
  Page,
  ShapeElement,
  StrokeElement,
  StrokePoint,
  TextElement,
} from '../types';

export function computeStrokeBounds(points: StrokePoint[], width: number): Bounds {
  if (points.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < points.length; i++) {
    const [x, y] = points[i];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  const pad = Math.max(4, width * 0.8);
  return {
    minX: minX - pad,
    minY: minY - pad,
    maxX: maxX + pad,
    maxY: maxY + pad,
  };
}

export function computeElementBounds(el: CanvasElement): Bounds {
  switch (el.type) {
    case 'stroke':
      return computeStrokeBounds(el.points, el.width);
    case 'shape': {
      const pad = Math.max(6, el.strokeWidth);
      return {
        minX: Math.min(el.x1, el.x2) - pad,
        minY: Math.min(el.y1, el.y2) - pad,
        maxX: Math.max(el.x1, el.x2) + pad,
        maxY: Math.max(el.y1, el.y2) + pad,
      };
    }
    case 'text':
      return {
        minX: el.x,
        minY: el.y,
        maxX: el.x + Math.max(40, el.width),
        maxY: el.y + Math.max(24, el.height),
      };
    case 'image':
      return {
        minX: el.x,
        minY: el.y,
        maxX: el.x + el.width,
        maxY: el.y + el.height,
      };
  }
}

export function ensureBounds(el: CanvasElement): Bounds {
  if (el.bounds) return el.bounds;
  const b = computeElementBounds(el);
  el.bounds = b;
  return b;
}

export function boundsIntersect(a: Bounds, b: Bounds): boolean {
  return !(a.maxX < b.minX || a.minX > b.maxX || a.maxY < b.minY || a.minY > b.maxY);
}

/**
 * Converts a closed outline polygon from perfect-freehand into a smooth quadratic Canvas Path2D.
 */
function buildOutlinePath(outlinePoints: number[][]): Path2D | null {
  const len = outlinePoints.length;
  if (len === 0) return null;

  const path = new Path2D();
  if (len === 1) {
    const [x, y] = outlinePoints[0];
    path.arc(x, y, 1, 0, Math.PI * 2);
    return path;
  }

  let [p0x, p0y] = outlinePoints[0];
  let [p1x, p1y] = outlinePoints[1];
  path.moveTo(p0x, p0y);

  for (let i = 1; i < len - 1; i++) {
    p0x = outlinePoints[i][0];
    p0y = outlinePoints[i][1];
    p1x = outlinePoints[i + 1][0];
    p1y = outlinePoints[i + 1][1];
    path.quadraticCurveTo(p0x, p0y, (p0x + p1x) / 2, (p0y + p1y) / 2);
  }
  path.closePath();
  return path;
}

/**
 * Renders the paper surface background (warm white, blue faint lines, grid, dots, optional left margin).
 */
export function renderPaperBackground(
  ctx: CanvasRenderingContext2D,
  page: Pick<Page, 'size' | 'paperType' | 'showMargin'>,
  options?: { transparent?: boolean; showShadow?: boolean }
): void {
  const { width, height } = page.size;

  ctx.save();
  if (!options?.transparent) {
    if (options?.showShadow) {
      ctx.shadowColor = 'rgba(26, 32, 46, 0.14)';
      ctx.shadowBlur = 18;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 4;
    }
    ctx.fillStyle = '#fcfaf4';
    ctx.fillRect(0, 0, width, height);
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    // Subtle crisp paper border
    ctx.strokeStyle = 'rgba(130, 125, 112, 0.22)';
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, width - 1, height - 1);
  }

  // Pattern rendering
  if (page.paperType === 'lined') {
    const lineSpacing = 36;
    const startY = 82;
    ctx.strokeStyle = 'rgba(98, 134, 184, 0.28)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let y = startY; y < height - 28; y += lineSpacing) {
      const sy = Math.round(y) + 0.5;
      ctx.moveTo(0, sy);
      ctx.lineTo(width, sy);
    }
    ctx.stroke();

    // Soft header rule
    ctx.strokeStyle = 'rgba(98, 134, 184, 0.42)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(0, 46.5);
    ctx.lineTo(width, 46.5);
    ctx.stroke();
  } else if (page.paperType === 'grid') {
    const step = 28;
    ctx.strokeStyle = 'rgba(98, 134, 184, 0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = step; x < width; x += step) {
      const sx = Math.round(x) + 0.5;
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, height);
    }
    for (let y = step; y < height; y += step) {
      const sy = Math.round(y) + 0.5;
      ctx.moveTo(0, sy);
      ctx.lineTo(width, sy);
    }
    ctx.stroke();
  } else if (page.paperType === 'dot') {
    const step = 28;
    ctx.fillStyle = 'rgba(98, 134, 184, 0.4)';
    ctx.beginPath();
    for (let y = step; y < height - 10; y += step) {
      for (let x = step; x < width - 10; x += step) {
        ctx.moveTo(x + 1.3, y);
        ctx.arc(x, y, 1.3, 0, Math.PI * 2);
      }
    }
    ctx.fill();
  }

  // Optional subtle left margin line (as specified)
  if (page.showMargin && page.paperType !== 'blank') {
    const marginX = 68.5;
    ctx.strokeStyle = 'rgba(206, 92, 92, 0.36)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(marginX, 0);
    ctx.lineTo(marginX, height);
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * Renders a single stroke cleanly.
 * Highlighter uses a single unified path so overlapping turns never double-darken opacity.
 */
export function renderStroke(
  ctx: CanvasRenderingContext2D,
  stroke: StrokeElement,
  isLive = false
): void {
  const { points, tool, color, width, opacity, smoothing } = stroke;
  if (points.length === 0) return;

  ctx.save();

  if (tool === 'highlighter') {
    // Semi-transparent multiply-like highlight rendered as ONE stroke so opacity never compounds on itself
    ctx.globalAlpha = opacity * 0.36;
    ctx.globalCompositeOperation = 'multiply';
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineCap = 'square';
    ctx.lineJoin = 'round';
    ctx.lineWidth = width;

    if (points.length === 1) {
      const [x, y] = points[0];
      ctx.fillRect(x - width / 2, y - width / 2, width, width);
    } else {
      ctx.beginPath();
      ctx.moveTo(points[0][0], points[0][1]);
      for (let i = 1; i < points.length - 1; i++) {
        const cx = points[i][0];
        const cy = points[i][1];
        const nx = (cx + points[i + 1][0]) / 2;
        const ny = (cy + points[i + 1][1]) / 2;
        ctx.quadraticCurveTo(cx, cy, nx, ny);
      }
      const last = points[points.length - 1];
      ctx.lineTo(last[0], last[1]);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  if (tool === 'pencil') {
    ctx.globalAlpha = opacity * 0.78;
    const outline = getStroke(points, {
      size: width * 1.05,
      thinning: 0.38,
      smoothing: 0.3 + smoothing * 0.45,
      streamline: 0.25 + smoothing * 0.35,
      simulatePressure: false,
      last: !isLive,
      easing: (t) => t,
    });
    const path = buildOutlinePath(outline);
    if (path) {
      ctx.fillStyle = color;
      ctx.fill(path);
      // Light graphite edge pass for subtle pencil tooth
      ctx.globalAlpha = opacity * 0.25;
      ctx.strokeStyle = color;
      ctx.lineWidth = 0.7;
      ctx.setLineDash([1.5, 2]);
      ctx.stroke(path);
      ctx.setLineDash([]);
    }
    ctx.restore();
    return;
  }

  // Default: Pen (fountain/gel feel with pressure sensitivity)
  ctx.globalAlpha = opacity;
  if (points.length === 1) {
    const [x, y, p] = points[0];
    const r = Math.max(0.8, (width * (0.45 + p * 0.65)) / 2);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  const outline = getStroke(points, {
    size: width,
    thinning: 0.46,
    smoothing: 0.35 + smoothing * 0.45,
    streamline: 0.2 + smoothing * 0.35,
    simulatePressure: false,
    last: !isLive,
  });

  const path = buildOutlinePath(outline);
  if (path) {
    ctx.fillStyle = color;
    ctx.fill(path);
  }
  ctx.restore();
}

export function renderShape(ctx: CanvasRenderingContext2D, shape: ShapeElement): void {
  const { shapeKind, color, strokeWidth, fillColor, opacity, x1, y1, x2, y2 } = shape;
  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.strokeStyle = color;
  ctx.lineWidth = strokeWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const minX = Math.min(x1, x2);
  const minY = Math.min(y1, y2);
  const w = Math.abs(x2 - x1);
  const h = Math.abs(y2 - y1);

  ctx.beginPath();
  switch (shapeKind) {
    case 'line':
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      break;
    case 'arrow': {
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      const angle = Math.atan2(y2 - y1, x2 - x1);
      const headLen = Math.max(12, strokeWidth * 4);
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(
        x2 - headLen * Math.cos(angle - Math.PI / 6),
        y2 - headLen * Math.sin(angle - Math.PI / 6)
      );
      ctx.moveTo(x2, y2);
      ctx.lineTo(
        x2 - headLen * Math.cos(angle + Math.PI / 6),
        y2 - headLen * Math.sin(angle + Math.PI / 6)
      );
      ctx.stroke();
      break;
    }
    case 'rect':
      if (fillColor) {
        ctx.fillStyle = fillColor;
        ctx.globalAlpha = opacity * 0.2;
        ctx.fillRect(minX, minY, w, h);
        ctx.globalAlpha = opacity;
      }
      ctx.strokeRect(minX, minY, w, h);
      break;
    case 'circle': {
      const cx = (x1 + x2) / 2;
      const cy = (y1 + y2) / 2;
      const rx = w / 2;
      const ry = h / 2;
      ctx.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
      if (fillColor) {
        ctx.fillStyle = fillColor;
        ctx.globalAlpha = opacity * 0.2;
        ctx.fill();
        ctx.globalAlpha = opacity;
      }
      ctx.stroke();
      break;
    }
    case 'triangle': {
      ctx.moveTo((x1 + x2) / 2, minY);
      ctx.lineTo(minX + w, minY + h);
      ctx.lineTo(minX, minY + h);
      ctx.closePath();
      if (fillColor) {
        ctx.fillStyle = fillColor;
        ctx.globalAlpha = opacity * 0.2;
        ctx.fill();
        ctx.globalAlpha = opacity;
      }
      ctx.stroke();
      break;
    }
  }
  ctx.restore();
}

export function renderTextElement(ctx: CanvasRenderingContext2D, el: TextElement): void {
  if (!el.text) return;
  ctx.save();
  ctx.direction = el.direction;
  ctx.fillStyle = el.color;
  const family =
    el.fontFamily === 'math'
      ? '"STIX Two Math", "Cambria Math", "Times New Roman", serif'
      : '"Almarai", "Tajawal", "Geeza Pro", "Arial", sans-serif';
  ctx.font = `${el.bold ? '700' : '500'} ${el.fontSize}px ${family}`;
  ctx.textBaseline = 'top';
  ctx.textAlign = el.direction === 'rtl' ? 'right' : 'left';

  const lineHeight = el.fontSize * 1.45;
  const lines = el.text.split('\n');
  const startX = el.direction === 'rtl' ? el.x + el.width : el.x;
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], startX, el.y + i * lineHeight, Math.max(40, el.width));
  }
  ctx.restore();
}

export function renderImageElement(
  ctx: CanvasRenderingContext2D,
  el: ImageElement,
  bitmap: HTMLImageElement | ImageBitmap | null
): void {
  ctx.save();
  ctx.globalAlpha = el.opacity;
  if (bitmap) {
    ctx.drawImage(bitmap, el.x, el.y, el.width, el.height);
  } else {
    ctx.fillStyle = 'rgba(130, 140, 160, 0.16)';
    ctx.fillRect(el.x, el.y, el.width, el.height);
    ctx.strokeStyle = 'rgba(100, 110, 130, 0.4)';
    ctx.setLineDash([5, 5]);
    ctx.strokeRect(el.x, el.y, el.width, el.height);
  }
  ctx.restore();
}

export function renderElement(
  ctx: CanvasRenderingContext2D,
  el: CanvasElement,
  imageLookup: (assetId: string) => HTMLImageElement | ImageBitmap | null
): void {
  switch (el.type) {
    case 'stroke':
      renderStroke(ctx, el, false);
      break;
    case 'shape':
      renderShape(ctx, el);
      break;
    case 'text':
      renderTextElement(ctx, el);
      break;
    case 'image':
      renderImageElement(ctx, el, imageLookup(el.assetId));
      break;
  }
}

/**
 * Measures distance from a point to a line segment.
 */
export function pointToSegmentDistSq(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    const ex = px - x1;
    const ey = py - y1;
    return ex * ex + ey * ey;
  }
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const cx = x1 + t * dx;
  const cy = y1 + t * dy;
  const ex = px - cx;
  const ey = py - cy;
  return ex * ex + ey * ey;
}

/**
 * Tests if a circle centered at (cx, cy) with radius r intersects a stroke element.
 */
export function hitTestStroke(stroke: StrokeElement, cx: number, cy: number, radius: number): boolean {
  const b = ensureBounds(stroke);
  const query: Bounds = { minX: cx - radius, minY: cy - radius, maxX: cx + radius, maxY: cy + radius };
  if (!boundsIntersect(b, query)) return false;

  const effectiveR = radius + stroke.width * 0.5;
  const rSq = effectiveR * effectiveR;
  const pts = stroke.points;
  if (pts.length === 1) {
    const dx = cx - pts[0][0];
    const dy = cy - pts[0][1];
    return dx * dx + dy * dy <= rSq;
  }
  for (let i = 0; i < pts.length - 1; i++) {
    if (pointToSegmentDistSq(cx, cy, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]) <= rSq) {
      return true;
    }
  }
  return false;
}

/**
 * Splits a stroke where points fall inside the eraser circle (partial eraser).
 * Returns new sub-strokes (or empty array if fully erased).
 */
export function splitStrokeByEraser(
  stroke: StrokeElement,
  cx: number,
  cy: number,
  radius: number,
  idGen: () => string
): StrokeElement[] {
  const r = radius + stroke.width * 0.35;
  const rSq = r * r;
  const chunks: StrokePoint[][] = [];
  let current: StrokePoint[] = [];

  for (let i = 0; i < stroke.points.length; i++) {
    const pt = stroke.points[i];
    const dx = pt[0] - cx;
    const dy = pt[1] - cy;
    if (dx * dx + dy * dy <= rSq) {
      if (current.length >= 2) {
        chunks.push(current);
      }
      current = [];
    } else {
      current.push(pt);
    }
  }
  if (current.length >= 2) {
    chunks.push(current);
  }

  return chunks.map((pts) => ({
    ...stroke,
    id: idGen(),
    points: pts,
    bounds: computeStrokeBounds(pts, stroke.width),
    updatedAt: Date.now(),
  }));
}

export function hitTestElement(el: CanvasElement, x: number, y: number, tolerance = 8): boolean {
  if (el.type === 'stroke') {
    return hitTestStroke(el, x, y, tolerance);
  }
  const b = ensureBounds(el);
  if (el.type === 'text' || el.type === 'image') {
    return x >= b.minX - tolerance && x <= b.maxX + tolerance && y >= b.minY - tolerance && y <= b.maxY + tolerance;
  }
  // Shape hit-testing
  if (el.shapeKind === 'line' || el.shapeKind === 'arrow') {
    const r = tolerance + el.strokeWidth * 0.6;
    return pointToSegmentDistSq(x, y, el.x1, el.y1, el.x2, el.y2) <= r * r;
  }
  return x >= b.minX - tolerance && x <= b.maxX + tolerance && y >= b.minY - tolerance && y <= b.maxY + tolerance;
}
