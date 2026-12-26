import { jsPDF } from 'jspdf';
import { Page } from '../types';
import { renderElement, renderPaperBackground } from '../canvas/StrokeRenderer';

export interface ExportOptions {
  includeBackground: boolean;
  scale?: number; // 1.5 - 3
}

/**
 * Renders a single page onto an offscreen canvas with ONLY paper & user elements
 * (never toolbar, never selection boxes, never cartoon arms).
 */
export function renderPageToCanvas(
  page: Page,
  imageLookup: (assetId: string) => HTMLImageElement | ImageBitmap | null,
  options: ExportOptions = { includeBackground: true, scale: 2 }
): HTMLCanvasElement {
  const scale = options.scale ?? 2;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(page.size.width * scale);
  canvas.height = Math.round(page.size.height * scale);

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('تعذر إنشاء سطح تصدير Canvas 2D');
  }

  ctx.save();
  ctx.scale(scale, scale);

  if (options.includeBackground) {
    renderPaperBackground(ctx, page, { transparent: false, showShadow: false });
  } else {
    ctx.clearRect(0, 0, page.size.width, page.size.height);
  }

  for (const el of page.elements) {
    renderElement(ctx, el, imageLookup);
  }

  ctx.restore();
  return canvas;
}

export async function exportPageAsPng(
  page: Page,
  filename: string,
  imageLookup: (assetId: string) => HTMLImageElement | ImageBitmap | null,
  options: ExportOptions = { includeBackground: true, scale: 2 }
): Promise<Blob> {
  const canvas = renderPageToCanvas(page, imageLookup, options);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('فشل توليد صورة PNG'))),
      'image/png'
    );
  });

  triggerBlobDownload(blob, filename.endsWith('.png') ? filename : `${filename}.png`);
  return blob;
}

export async function exportNotebookAsPdf(
  title: string,
  pages: Page[],
  imageLookup: (assetId: string) => HTMLImageElement | ImageBitmap | null,
  options: ExportOptions = { includeBackground: true, scale: 2 }
): Promise<Blob> {
  if (pages.length === 0) {
    throw new Error('لا توجد صفحات للتصدير.');
  }

  const first = pages[0];
  const pdf = new jsPDF({
    orientation: first.size.width > first.size.height ? 'landscape' : 'portrait',
    unit: 'pt',
    format: [first.size.width, first.size.height],
    compress: true,
  });

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    if (i > 0) {
      pdf.addPage(
        [page.size.width, page.size.height],
        page.size.width > page.size.height ? 'landscape' : 'portrait'
      );
    }

    const canvas = renderPageToCanvas(page, imageLookup, {
      includeBackground: options.includeBackground,
      scale: options.scale ?? 1.75,
    });

    const dataUrl = options.includeBackground
      ? canvas.toDataURL('image/jpeg', 0.92)
      : canvas.toDataURL('image/png');
    const format = options.includeBackground ? 'JPEG' : 'PNG';

    pdf.addImage(dataUrl, format, 0, 0, page.size.width, page.size.height, undefined, 'FAST');
  }

  const blob = pdf.output('blob');
  const safeName = title.trim().replace(/[\\/:*?"<>|]/g, '_') || 'alkurras';
  triggerBlobDownload(blob, `${safeName}.pdf`);
  return blob;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
