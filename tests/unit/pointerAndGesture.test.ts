import { describe, expect, it, vi } from 'vitest';
import { GestureManager } from '../../src/input/GestureManager';
import { InputCallbacks, PointerInputManager } from '../../src/input/PointerInputManager';
import { InputMode, ToolId } from '../../src/types';

function createMockCallbacks(tool: ToolId = 'pen', mode: InputMode = 'pen', tapUndo = false): InputCallbacks {
  return {
    getTool: () => tool,
    getInputMode: () => mode,
    isTwoFingerTapUndoEnabled: () => tapUndo,
    onStateChange: vi.fn(),
    onStrokeStart: vi.fn(),
    onStrokeMove: vi.fn(),
    onStrokeEnd: vi.fn(),
    onStrokeCancel: vi.fn(),
    onEraseStart: vi.fn(),
    onEraseMove: vi.fn(),
    onEraseEnd: vi.fn(),
    onSelectStart: vi.fn(),
    onSelectMove: vi.fn(),
    onSelectEnd: vi.fn(),
    onShapeStart: vi.fn(),
    onShapeMove: vi.fn(),
    onShapeEnd: vi.fn(),
    onTextTap: vi.fn(),
    onPanStart: vi.fn(),
    onPanMove: vi.fn(),
    onPanEnd: vi.fn(),
    onPinchStart: vi.fn(),
    onPinchMove: vi.fn(),
    onPinchEnd: vi.fn(),
    onTwoFingerTapUndo: vi.fn(),
    onPenHover: vi.fn(),
    onPenLeave: vi.fn(),
    onPalmRejected: vi.fn(),
    onWheel: vi.fn(),
  };
}

function fakePointer(overrides: Partial<PointerEvent>): PointerEvent {
  return {
    pointerId: 1,
    pointerType: 'pen',
    clientX: 100,
    clientY: 100,
    pressure: 0.6,
    timeStamp: 1000,
    buttons: 1,
    button: 0,
    shiftKey: false,
    isPrimary: true,
    ...overrides,
  } as PointerEvent;
}

describe('PointerInputManager & GestureManager', () => {
  it('rejects single touch in default pen mode while allowing pen strokes', () => {
    const cb = createMockCallbacks('pen', 'pen');
    const mgr = new PointerInputManager(cb);

    mgr.handlePointerDown(fakePointer({ pointerId: 10, pointerType: 'touch' }));
    expect(cb.onStrokeStart).not.toHaveBeenCalled();
    expect(cb.onPalmRejected).toHaveBeenCalledTimes(1);
    expect(mgr.getState()).toBe('idle');

    mgr.handlePointerDown(fakePointer({ pointerId: 1, pointerType: 'pen', timeStamp: 1010 }));
    expect(cb.onStrokeStart).toHaveBeenCalledTimes(1);
    expect(mgr.getState()).toBe('drawing');

    // Touch while pen active is rejected
    mgr.handlePointerDown(fakePointer({ pointerId: 11, pointerType: 'touch', timeStamp: 1050 }));
    expect(mgr.getState()).toBe('drawing');
    expect(cb.onPinchStart).not.toHaveBeenCalled();

    mgr.handlePointerCancel(fakePointer({ pointerId: 1, pointerType: 'pen', timeStamp: 1100 }));
    expect(cb.onStrokeCancel).toHaveBeenCalledTimes(1);
    expect(mgr.getState()).toBe('idle');
  });

  it('never triggers two-finger undo when pinching or panning', () => {
    const gm = new GestureManager();
    gm.addTouch(1, 100, 100, 0);
    gm.addTouch(2, 200, 100, 10);

    // Move fingers apart (pinch)
    const frame = gm.updateTouch(2, 280, 100);
    expect(frame).not.toBeNull();
    expect(frame!.scaleFactor).toBeGreaterThan(1.5);

    const r1 = gm.removeTouch(1, 120, true);
    const r2 = gm.removeTouch(2, 130, true);
    expect(r1.twoFingerTapUndo).toBe(false);
    expect(r2.twoFingerTapUndo).toBe(false);
  });

  it('triggers two-finger tap undo ONLY when enabled, fast, and stationary', () => {
    const gm = new GestureManager();
    gm.addTouch(1, 100, 100, 0);
    gm.addTouch(2, 220, 100, 15);
    gm.removeTouch(1, 120, true);
    const done = gm.removeTouch(2, 135, true);
    expect(done.twoFingerTapUndo).toBe(true);

    // Disabled by default -> returns false
    gm.addTouch(1, 100, 100, 500);
    gm.addTouch(2, 220, 100, 510);
    gm.removeTouch(1, 560, false);
    const disabled = gm.removeTouch(2, 570, false);
    expect(disabled.twoFingerTapUndo).toBe(false);
  });

  it('transitions cleanly into pinching on deliberate two-finger touch and exits safely', () => {
    const cb = createMockCallbacks('pen', 'pen', false);
    const mgr = new PointerInputManager(cb);

    mgr.handlePointerDown(fakePointer({ pointerId: 2, pointerType: 'touch', clientX: 100, clientY: 200, timeStamp: 1000 }));
    mgr.handlePointerDown(fakePointer({ pointerId: 3, pointerType: 'touch', clientX: 250, clientY: 200, timeStamp: 1010 }));
    expect(mgr.getState()).toBe('pinching');
    expect(cb.onPinchStart).toHaveBeenCalledTimes(1);

    mgr.handlePointerMove(fakePointer({ pointerId: 3, pointerType: 'touch', clientX: 310, clientY: 210, timeStamp: 1040 }));
    expect(cb.onPinchMove).toHaveBeenCalledTimes(1);

    mgr.handlePointerUp(fakePointer({ pointerId: 2, pointerType: 'touch', timeStamp: 1080 }));
    expect(mgr.getState()).toBe('idle');
    expect(cb.onPinchEnd).toHaveBeenCalledTimes(1);
    expect(cb.onTwoFingerTapUndo).not.toHaveBeenCalled();
  });
});
