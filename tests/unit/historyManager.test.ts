import { describe, expect, it } from 'vitest';
import {
  createAddElementsCommand,
  createReplaceElementsCommand,
  HistoryManager,
} from '../../src/canvas/HistoryManager';
import { CanvasElement, StrokeElement } from '../../src/types';

function makeStroke(id: string, offset = 0): StrokeElement {
  return {
    id,
    pageId: 'pg_1',
    type: 'stroke',
    tool: 'pen',
    color: '#1e2433',
    width: 3,
    opacity: 1,
    smoothing: 0.5,
    points: [
      [10 + offset, 20, 0.5, 1],
      [40 + offset, 50, 0.6, 10],
    ],
    createdAt: 1,
    updatedAt: 1,
  };
}

describe('HistoryManager', () => {
  it('draws 100 consecutive strokes and undoes/redoes all of them without data loss', () => {
    const history = new HistoryManager(250);
    const store = new Map<string, CanvasElement[]>([['pg_1', []]]);
    const get = (id: string) => store.get(id) ?? [];
    const set = (id: string, next: CanvasElement[]) => store.set(id, next);

    for (let i = 0; i < 100; i++) {
      const s = makeStroke(`st_${i}`, i * 2);
      const cmd = createAddElementsCommand('pg_1', [s]);
      cmd.redo(get, set);
      history.push(cmd);
    }

    expect(get('pg_1').length).toBe(100);
    expect(history.getSnapshot().undoCount).toBe(100);

    for (let i = 0; i < 100; i++) {
      history.undo(get, set);
    }
    expect(get('pg_1').length).toBe(0);
    expect(history.getSnapshot().canUndo).toBe(false);
    expect(history.getSnapshot().redoCount).toBe(100);

    for (let i = 0; i < 100; i++) {
      history.redo(get, set);
    }
    expect(get('pg_1').length).toBe(100);
    expect(get('pg_1')[99].id).toBe('st_99');
  });

  it('clears redo stack when a new command is executed after undo', () => {
    const history = new HistoryManager();
    const store = new Map<string, CanvasElement[]>([['pg_1', []]]);
    const get = (id: string) => store.get(id) ?? [];
    const set = (id: string, next: CanvasElement[]) => store.set(id, next);

    const c1 = createAddElementsCommand('pg_1', [makeStroke('a')]);
    c1.redo(get, set);
    history.push(c1);

    const c2 = createAddElementsCommand('pg_1', [makeStroke('b')]);
    c2.redo(get, set);
    history.push(c2);

    history.undo(get, set);
    expect(history.getSnapshot().canRedo).toBe(true);

    const c3 = createAddElementsCommand('pg_1', [makeStroke('c')]);
    c3.redo(get, set);
    history.push(c3);

    expect(history.getSnapshot().canRedo).toBe(false);
    expect(get('pg_1').map((e) => e.id)).toEqual(['a', 'c']);
  });

  it('supports atomic partial-erase replacement undo/redo', () => {
    const history = new HistoryManager();
    const orig = makeStroke('orig');
    const part1 = makeStroke('part_1', 0);
    const part2 = makeStroke('part_2', 60);
    const store = new Map<string, CanvasElement[]>([['pg_1', [orig]]]);
    const get = (id: string) => store.get(id) ?? [];
    const set = (id: string, next: CanvasElement[]) => store.set(id, next);

    const replace = createReplaceElementsCommand('pg_1', [orig], [part1, part2], 'مسح جزئي');
    replace.redo(get, set);
    history.push(replace);

    expect(get('pg_1').map((e) => e.id)).toEqual(['part_1', 'part_2']);
    history.undo(get, set);
    expect(get('pg_1').map((e) => e.id)).toEqual(['orig']);
    history.redo(get, set);
    expect(get('pg_1').map((e) => e.id)).toEqual(['part_1', 'part_2']);
  });
});
