import { describe, expect, it } from 'vitest';
import { computePageLayouts, CoordinateMapper } from '../../src/canvas/CoordinateMapper';
import { DEFAULT_PAGE_SIZE, Page, PAGE_GAP } from '../../src/types';

function makePages(count: number): Page[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `pg_${i}`,
    notebookId: 'nb_1',
    size: { ...DEFAULT_PAGE_SIZE },
    paperType: 'lined',
    showMargin: true,
    elements: [],
    createdAt: 0,
    updatedAt: 0,
  }));
}

describe('CoordinateMapper', () => {
  it('round-trips client -> page -> client with sub-pixel accuracy across zoom & scroll', () => {
    const pages = makePages(4);
    const layouts = computePageLayouts(pages);
    const mapper = new CoordinateMapper(
      { left: 16, top: 12, width: 1024, height: 768 },
      { scrollX: 45, scrollY: 620, zoom: 1.75 }
    );
    mapper.setLayouts(layouts);

    const testClientPts = [
      { x: 100, y: 120 },
      { x: 520, y: 390 },
      { x: 960, y: 700 },
    ];

    for (const pt of testClientPts) {
      const pageHit = mapper.hitTestPage(pt.x, pt.y, true);
      expect(pageHit).not.toBeNull();
      const back = mapper.pageToClient(pageHit!.pageId, pageHit!.x, pageHit!.y);
      expect(back).not.toBeNull();
      expect(Math.abs(back!.x - pt.x)).toBeLessThan(1e-6);
      expect(Math.abs(back!.y - pt.y)).toBeLessThan(1e-6);
    }
  });

  it('pins the exact document point under the gesture center when zooming', () => {
    const pages = makePages(3);
    const mapper = new CoordinateMapper(
      { left: 0, top: 0, width: 1280, height: 800 },
      { scrollX: 20, scrollY: 300, zoom: 1.0 }
    );
    mapper.setLayouts(computePageLayouts(pages));

    const anchorVx = 420;
    const anchorVy = 310;
    const docBefore = mapper.viewportToDoc(anchorVx, anchorVy);

    const zoomedCam = mapper.computeZoomAround(anchorVx, anchorVy, 2.25);
    mapper.setCamera(zoomedCam);

    const docAfter = mapper.viewportToDoc(anchorVx, anchorVy);
    expect(Math.abs(docAfter.x - docBefore.x)).toBeLessThan(1e-6);
    expect(Math.abs(docAfter.y - docBefore.y)).toBeLessThan(1e-6);
  });

  it('computes visible pages only (virtualization) instead of all pages', () => {
    const pages = makePages(20);
    const mapper = new CoordinateMapper(
      { left: 0, top: 0, width: 1024, height: 768 },
      { scrollX: 0, scrollY: 5 * (DEFAULT_PAGE_SIZE.height + PAGE_GAP), zoom: 1 }
    );
    mapper.setLayouts(computePageLayouts(pages));

    const visible = mapper.getVisiblePages(100);
    expect(visible.length).toBeGreaterThanOrEqual(1);
    expect(visible.length).toBeLessThanOrEqual(3);
    expect(visible.some((p) => p.index === 5)).toBe(true);
    expect(visible.some((p) => p.index === 0)).toBe(false);
    expect(visible.some((p) => p.index === 19)).toBe(false);
  });

  it('clamps zoom safely and computes reasonable fit zoom across device widths', () => {
    const mapper = new CoordinateMapper(
      { left: 0, top: 0, width: 360, height: 740 },
      { scrollX: 0, scrollY: 0, zoom: 1 }
    );
    const mobileFit = mapper.computeFitZoom(794, 16);
    expect(mobileFit).toBeGreaterThanOrEqual(0.4);
    expect(mobileFit).toBeLessThan(0.6);

    mapper.setViewport({ left: 0, top: 0, width: 1440, height: 900 });
    const desktopFit = mapper.computeFitZoom(794, 24);
    expect(desktopFit).toBeCloseTo(1.15, 2);
  });
});
