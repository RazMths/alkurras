import { CanvasElement, PaperType } from '../types';

export interface HistoryCommand {
  id: string;
  pageId: string;
  label: string;
  undo(getElements: (pageId: string) => CanvasElement[], setElements: (pageId: string, next: CanvasElement[]) => void): void;
  redo(getElements: (pageId: string) => CanvasElement[], setElements: (pageId: string, next: CanvasElement[]) => void): void;
}

export interface PageMetaChangeCommand {
  kind: 'paper-meta';
  pageId: string;
  prevPaperType: PaperType;
  nextPaperType: PaperType;
  prevShowMargin: boolean;
  nextShowMargin: boolean;
}

function cloneElement(el: CanvasElement): CanvasElement {
  if (el.type === 'stroke') {
    return {
      ...el,
      points: el.points.map((p) => [p[0], p[1], p[2], p[3]] as [number, number, number, number]),
      bounds: el.bounds ? { ...el.bounds } : undefined,
    };
  }
  return {
    ...el,
    bounds: el.bounds ? { ...el.bounds } : undefined,
  };
}

let cmdCounter = 1;
function nextCmdId(): string {
  return `cmd_${cmdCounter++}`;
}

export function createAddElementsCommand(pageId: string, elements: CanvasElement[], label = 'إضافة'): HistoryCommand {
  const snapshot = elements.map(cloneElement);
  const ids = new Set(snapshot.map((e) => e.id));
  return {
    id: nextCmdId(),
    pageId,
    label,
    undo(getEls, setEls) {
      setEls(pageId, getEls(pageId).filter((el) => !ids.has(el.id)));
    },
    redo(getEls, setEls) {
      const existing = getEls(pageId).filter((el) => !ids.has(el.id));
      setEls(pageId, [...existing, ...snapshot.map(cloneElement)]);
    },
  };
}

export function createRemoveElementsCommand(
  pageId: string,
  removed: CanvasElement[],
  label = 'حذف'
): HistoryCommand {
  const snapshot = removed.map(cloneElement);
  const ids = new Set(snapshot.map((e) => e.id));
  return {
    id: nextCmdId(),
    pageId,
    label,
    undo(getEls, setEls) {
      const existing = getEls(pageId).filter((el) => !ids.has(el.id));
      setEls(pageId, [...existing, ...snapshot.map(cloneElement)]);
    },
    redo(getEls, setEls) {
      setEls(pageId, getEls(pageId).filter((el) => !ids.has(el.id)));
    },
  };
}

/**
 * Atomic command that replaces removed elements with added elements
 * (ideal for partial eraser transactions, moves, resizes, text edits).
 */
export function createReplaceElementsCommand(
  pageId: string,
  before: CanvasElement[],
  after: CanvasElement[],
  label = 'تعديل'
): HistoryCommand {
  const beforeSnap = before.map(cloneElement);
  const afterSnap = after.map(cloneElement);
  const beforeIds = new Set(beforeSnap.map((e) => e.id));
  const afterIds = new Set(afterSnap.map((e) => e.id));
  return {
    id: nextCmdId(),
    pageId,
    label,
    undo(getEls, setEls) {
      const kept = getEls(pageId).filter((el) => !afterIds.has(el.id) && !beforeIds.has(el.id));
      setEls(pageId, [...kept, ...beforeSnap.map(cloneElement)]);
    },
    redo(getEls, setEls) {
      const kept = getEls(pageId).filter((el) => !beforeIds.has(el.id) && !afterIds.has(el.id));
      setEls(pageId, [...kept, ...afterSnap.map(cloneElement)]);
    },
  };
}

export interface HistorySnapshot {
  canUndo: boolean;
  canRedo: boolean;
  undoCount: number;
  redoCount: number;
}

/**
 * Command-based undo/redo history manager.
 * Stores compact delta commands per completed stroke/operation instead of full page clones.
 * Clears redo stack on any new pushed command.
 */
export class HistoryManager {
  private undoStack: HistoryCommand[] = [];
  private redoStack: HistoryCommand[] = [];
  private maxDepth: number;
  private listeners = new Set<(snap: HistorySnapshot) => void>();

  constructor(maxDepth = 200) {
    this.maxDepth = maxDepth;
  }

  subscribe(listener: (snap: HistorySnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => this.listeners.delete(listener);
  }

  getSnapshot(): HistorySnapshot {
    return {
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
      undoCount: this.undoStack.length,
      redoCount: this.redoStack.length,
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    this.listeners.forEach((fn) => fn(snap));
  }

  push(command: HistoryCommand): void {
    this.undoStack.push(command);
    if (this.undoStack.length > this.maxDepth) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
    this.emit();
  }

  undo(
    getElements: (pageId: string) => CanvasElement[],
    setElements: (pageId: string, next: CanvasElement[]) => void
  ): string | null {
    const cmd = this.undoStack.pop();
    if (!cmd) return null;
    cmd.undo(getElements, setElements);
    this.redoStack.push(cmd);
    this.emit();
    return cmd.pageId;
  }

  redo(
    getElements: (pageId: string) => CanvasElement[],
    setElements: (pageId: string, next: CanvasElement[]) => void
  ): string | null {
    const cmd = this.redoStack.pop();
    if (!cmd) return null;
    cmd.redo(getElements, setElements);
    this.undoStack.push(cmd);
    this.emit();
    return cmd.pageId;
  }

  clear(): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.emit();
  }

  clearPage(pageId: string): void {
    this.undoStack = this.undoStack.filter((c) => c.pageId !== pageId);
    this.redoStack = this.redoStack.filter((c) => c.pageId !== pageId);
    this.emit();
  }
}
