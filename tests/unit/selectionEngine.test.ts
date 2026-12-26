import { describe, expect, it } from 'vitest';
import {
  computeResizedBounds,
  selectElementsInLasso,
  selectElementsInRect,
  translateElement,
} from '../../src/canvas/SelectionEngine';
import { hitTestStroke, splitStrokeByEraser } from '../../src/canvas/StrokeRenderer';
import { ShapeElement, StrokeElement } from '../../src/types';

describe('SelectionEngine & StrokeRenderer hit-testing', () => {
  const stroke: StrokeElement = {
    id: 's1',
    pageId: 'p1',
    type: 'stroke',
    tool: 'pen',
    color: '#1e2433',
    width: 4,
    opacity: 1,
    smoothing: 0.5,
    points: [
      [100, 100, 0.5, 1],
      [120, 100, 0.5, 2],
      [140, 100, 0.5, 3],
      [160, 100, 0.5, 4],
      [180, 100, 0.5, 5],
      [200, 100, 0.5, 6],
    ],
    createdAt: 1,
    updatedAt: 1,
  };

  const shape: ShapeElement = {
    id: 'sh1',
    pageId: 'p1',
    type: 'shape',
    shapeKind: 'rect',
    color: '#c83e3b',
    strokeWidth: 3,
    fillColor: null,
    opacity: 1,
    x1: 300,
    y1: 300,
    x2: 400,
    y2: 380,
    createdAt: 1,
    updatedAt: 1,
  };

  it('selects elements accurately via rectangle marquee and freehand lasso', () => {
    const rectHit = selectElementsInRect([stroke, shape], {
      minX: 80,
      minY: 80,
      maxX: 220,
      maxY: 130,
    });
    expect(rectHit).toEqual(['s1']);

    const lassoHit = selectElementsInLasso(
      [stroke, shape],
      [
        { x: 280, y: 280 },
        { x: 430, y: 280 },
        { x: 430, y: 410 },
        { x: 280, y: 410 },
      ]
    );
    expect(lassoHit).toEqual(['sh1']);
  });

  it('translates elements and computes clamped resize bounds', () => {
    const moved = translateElement(shape, 50, -20) as ShapeElement;
    expect(moved.x1).toBe(350);
    expect(moved.y1).toBe(280);

    const resized = computeResizedBounds(
      { minX: 100, minY: 100, maxX: 200, maxY: 200 },
      'se',
      280,
      250
    );
    expect(resized.maxX).toBe(280);
    expect(resized.maxY).toBe(250);
  });

  it('hit-tests and partially splits strokes when erased in the middle', () => {
    expect(hitTestStroke(stroke, 150, 102, 12)).toBe(true);
    expect(hitTestStroke(stroke, 150, 200, 12)).toBe(false);

    let seq = 1;
    const pieces = splitStrokeByEraser(stroke, 150, 100, 14, () => `part_${seq++}`);
    expect(pieces.length).toBe(2);
    expect(pieces[0].points.length).toBeGreaterThanOrEqual(2);
    expect(pieces[1].points.length).toBeGreaterThanOrEqual(2);
  });
});
