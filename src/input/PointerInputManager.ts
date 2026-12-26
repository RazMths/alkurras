import { InputMode, InputState, ToolId } from '../types';
import { GestureManager, PinchFrame } from './GestureManager';

export interface NormalizedPointerEvent {
  pointerId: number;
  pointerType: string;
  clientX: number;
  clientY: number;
  pressure: number;
  timeStamp: number;
  buttons: number;
  shiftKey: boolean;
  isPrimary: boolean;
}

export interface InputCallbacks {
  getTool(): ToolId;
  getInputMode(): InputMode;
  isTwoFingerTapUndoEnabled(): boolean;
  onStateChange(state: InputState): void;
  onStrokeStart(ev: NormalizedPointerEvent): void;
  onStrokeMove(ev: NormalizedPointerEvent): void;
  onStrokeEnd(ev: NormalizedPointerEvent): void;
  onStrokeCancel(): void;
  onEraseStart(ev: NormalizedPointerEvent): void;
  onEraseMove(ev: NormalizedPointerEvent): void;
  onEraseEnd(): void;
  onSelectStart(ev: NormalizedPointerEvent): void;
  onSelectMove(ev: NormalizedPointerEvent): void;
  onSelectEnd(ev: NormalizedPointerEvent): void;
  onShapeStart(ev: NormalizedPointerEvent): void;
  onShapeMove(ev: NormalizedPointerEvent): void;
  onShapeEnd(ev: NormalizedPointerEvent): void;
  onTextTap(ev: NormalizedPointerEvent): void;
  onPanStart(clientX: number, clientY: number): void;
  onPanMove(dx: number, dy: number, clientX: number, clientY: number): void;
  onPanEnd(): void;
  onPinchStart(centerX: number, centerY: number): void;
  onPinchMove(frame: PinchFrame): void;
  onPinchEnd(): void;
  onTwoFingerTapUndo(): void;
  onPenHover(ev: NormalizedPointerEvent): void;
  onPenLeave(): void;
  onPalmRejected(): void;
  onWheel(ev: WheelEvent): void;
}

/**
 * Explicit pointer input state machine with palm rejection.
 * States: idle / drawing / erasing / selecting / panning / pinching / shaping
 *
 * Uses Pointer Events only (no duplicate touchstart/mousedown listeners).
 * In default `pen` mode:
 * - pen draws (and sets active pen lock while down or recently hovered)
 * - mouse draws on desktop
 * - single touch NEVER draws (rejected as accidental palm unless 2-finger pan/zoom)
 */
export class PointerInputManager {
  private element: HTMLElement | null = null;
  private cb: InputCallbacks;
  private state: InputState = 'idle';
  private activePointerId: number | null = null;
  private activePointerType: string | null = null;
  private lastPanX = 0;
  private lastPanY = 0;
  private lastPenActivityTime = -1;
  private penLockCooldownMs = 380;
  private spacePanPressed = false;
  private gestures = new GestureManager();

  constructor(callbacks: InputCallbacks) {
    this.cb = callbacks;
  }

  getState(): InputState {
    return this.state;
  }

  private setState(next: InputState): void {
    if (this.state !== next) {
      this.state = next;
      this.cb.onStateChange(next);
    }
  }

  setSpacePan(pressed: boolean): void {
    this.spacePanPressed = pressed;
  }

  attach(el: HTMLElement): void {
    this.detach();
    this.element = el;
    el.addEventListener('pointerdown', this.handlePointerDown);
    el.addEventListener('pointermove', this.handlePointerMove);
    el.addEventListener('pointerup', this.handlePointerUp);
    el.addEventListener('pointercancel', this.handlePointerCancel);
    el.addEventListener('lostpointercapture', this.handleLostPointerCapture);
    el.addEventListener('pointerleave', this.handlePointerLeave);
    el.addEventListener('wheel', this.handleWheel, { passive: false });
    el.addEventListener('contextmenu', this.handleContextMenu);
  }

  detach(): void {
    if (!this.element) return;
    const el = this.element;
    el.removeEventListener('pointerdown', this.handlePointerDown);
    el.removeEventListener('pointermove', this.handlePointerMove);
    el.removeEventListener('pointerup', this.handlePointerUp);
    el.removeEventListener('pointercancel', this.handlePointerCancel);
    el.removeEventListener('lostpointercapture', this.handleLostPointerCapture);
    el.removeEventListener('pointerleave', this.handlePointerLeave);
    el.removeEventListener('wheel', this.handleWheel);
    el.removeEventListener('contextmenu', this.handleContextMenu);
    this.element = null;
    this.reset();
  }

  reset(): void {
    this.cancelActiveAction();
    this.gestures.reset();
    this.activePointerId = null;
    this.activePointerType = null;
    this.setState('idle');
  }

  private normalizeEvent(e: PointerEvent): NormalizedPointerEvent {
    const pressure =
      e.pointerType === 'pen' && e.pressure > 0
        ? e.pressure
        : e.pointerType === 'touch' && e.pressure > 0
          ? e.pressure
          : 0.5;
    return {
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      clientX: e.clientX,
      clientY: e.clientY,
      pressure,
      timeStamp: e.timeStamp || performance.now(),
      buttons: e.buttons,
      shiftKey: e.shiftKey,
      isPrimary: e.isPrimary,
    };
  }

  private handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private handleWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.cb.onWheel(e);
  };

  private isPenLocked(now: number): boolean {
    return (
      this.activePointerType === 'pen' ||
      (this.lastPenActivityTime > 0 && now - this.lastPenActivityTime < this.penLockCooldownMs)
    );
  }

  private safeSetCapture(pointerId: number): void {
    try {
      this.element?.setPointerCapture(pointerId);
    } catch {
      // Ignore capture failure in synthetic tests or detached elements
    }
  }

  private safeReleaseCapture(pointerId: number): void {
    try {
      if (this.element?.hasPointerCapture(pointerId)) {
        this.element.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore
    }
  }

  private cancelActiveAction(): void {
    if (this.state === 'drawing') {
      this.cb.onStrokeCancel();
    } else if (this.state === 'erasing') {
      this.cb.onEraseEnd();
    } else if (this.state === 'panning') {
      this.cb.onPanEnd();
    } else if (this.state === 'pinching') {
      this.cb.onPinchEnd();
    }
  }

  public handlePointerDown = (e: PointerEvent): void => {
    const norm = this.normalizeEvent(e);
    const now = norm.timeStamp;
    const mode = this.cb.getInputMode();
    const tool = this.cb.getTool();

    // If a pen arrives, record pen timestamp and take priority over accidental touches
    if (norm.pointerType === 'pen') {
      this.lastPenActivityTime = now;
      if (this.state === 'pinching' || this.state === 'panning') {
        this.gestures.reset();
        this.cb.onPinchEnd();
        this.cb.onPanEnd();
        this.activePointerId = null;
        this.activePointerType = null;
        this.setState('idle');
      }
    }

    // Touch handling (palm rejection + deliberate two-finger navigation)
    if (norm.pointerType === 'touch') {
      // While pen is actively drawing or within cooldown, reject ALL touches as palm
      if (this.isPenLocked(now)) {
        this.cb.onPalmRejected();
        return;
      }

      const enteredPinch = this.gestures.addTouch(norm.pointerId, norm.clientX, norm.clientY, now);
      if (enteredPinch) {
        // Cancel any single-touch drawing/panning/selecting cleanly before entering pinch
        if (this.state !== 'idle' && this.state !== 'pinching') {
          this.cancelActiveAction();
        }
        this.activePointerId = null;
        this.activePointerType = 'touch';
        this.setState('pinching');
        this.cb.onPinchStart(norm.clientX, norm.clientY);
        return;
      }

      if (this.gestures.getTouchCount() > 1) {
        return;
      }

      // Single touch in default `pen` mode: ignore drawing (palm rejection), wait to see if 2nd finger joins
      if (mode === 'pen' && tool !== 'hand') {
        this.cb.onPalmRejected();
        return;
      }

      // Single touch in `hand` mode (or hand tool): pan
      if (mode === 'hand' || tool === 'hand') {
        this.activePointerId = norm.pointerId;
        this.activePointerType = 'touch';
        this.lastPanX = norm.clientX;
        this.lastPanY = norm.clientY;
        this.safeSetCapture(norm.pointerId);
        this.setState('panning');
        this.cb.onPanStart(norm.clientX, norm.clientY);
        return;
      }
    }

    // Ignore secondary pointers while another primary action is active
    if (this.activePointerId !== null && this.activePointerId !== norm.pointerId) {
      return;
    }

    // Middle mouse button or Spacebar always pans
    if (norm.pointerType === 'mouse' && (e.button === 1 || this.spacePanPressed)) {
      this.activePointerId = norm.pointerId;
      this.activePointerType = norm.pointerType;
      this.lastPanX = norm.clientX;
      this.lastPanY = norm.clientY;
      this.safeSetCapture(norm.pointerId);
      this.setState('panning');
      this.cb.onPanStart(norm.clientX, norm.clientY);
      return;
    }

    // Reject right-click
    if (norm.pointerType === 'mouse' && e.button === 2) {
      return;
    }

    // Hand tool or hand mode pans with mouse/pen too
    if (tool === 'hand' || (mode === 'hand' && norm.pointerType !== 'pen')) {
      this.activePointerId = norm.pointerId;
      this.activePointerType = norm.pointerType;
      this.lastPanX = norm.clientX;
      this.lastPanY = norm.clientY;
      this.safeSetCapture(norm.pointerId);
      this.setState('panning');
      this.cb.onPanStart(norm.clientX, norm.clientY);
      return;
    }

    // Route based on active tool
    this.activePointerId = norm.pointerId;
    this.activePointerType = norm.pointerType;
    this.safeSetCapture(norm.pointerId);

    switch (tool) {
      case 'pen':
      case 'pencil':
      case 'highlighter':
        this.setState('drawing');
        this.cb.onStrokeStart(norm);
        break;
      case 'eraser':
        this.setState('erasing');
        this.cb.onEraseStart(norm);
        break;
      case 'select':
        this.setState('selecting');
        this.cb.onSelectStart(norm);
        break;
      case 'shape':
        this.setState('shaping');
        this.cb.onShapeStart(norm);
        break;
      case 'text':
        this.cb.onTextTap(norm);
        this.activePointerId = null;
        this.activePointerType = null;
        this.safeReleaseCapture(norm.pointerId);
        this.setState('idle');
        break;
      case 'image':
        this.activePointerId = null;
        this.activePointerType = null;
        this.safeReleaseCapture(norm.pointerId);
        this.setState('idle');
        break;
    }
  };

  public handlePointerMove = (e: PointerEvent): void => {
    const norm = this.normalizeEvent(e);

    // Handle multi-touch pinch/pan
    if (norm.pointerType === 'touch' && this.gestures.getTouchCount() > 0) {
      if (this.isPenLocked(norm.timeStamp) && this.state === 'drawing') {
        return;
      }
      const frame = this.gestures.updateTouch(norm.pointerId, norm.clientX, norm.clientY);
      if (frame && this.state === 'pinching') {
        this.cb.onPinchMove(frame);
        return;
      }
    }

    // Hover preview for pen when idle (no ink)
    if (this.state === 'idle') {
      if (norm.pointerType === 'pen') {
        this.lastPenActivityTime = norm.timeStamp;
        this.cb.onPenHover(norm);
      }
      return;
    }

    if (this.activePointerId !== norm.pointerId) return;

    if (norm.pointerType === 'pen') {
      this.lastPenActivityTime = norm.timeStamp;
    }

    if (this.state === 'drawing') {
      // Use coalesced events when available for high-frequency stylus precision
      const coalesced =
        typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : null;
      if (coalesced && coalesced.length > 0) {
        for (let i = 0; i < coalesced.length; i++) {
          this.cb.onStrokeMove(this.normalizeEvent(coalesced[i]));
        }
      } else {
        this.cb.onStrokeMove(norm);
      }
      return;
    }

    if (this.state === 'erasing') {
      this.cb.onEraseMove(norm);
      return;
    }

    if (this.state === 'selecting') {
      this.cb.onSelectMove(norm);
      return;
    }

    if (this.state === 'shaping') {
      this.cb.onShapeMove(norm);
      return;
    }

    if (this.state === 'panning') {
      const dx = norm.clientX - this.lastPanX;
      const dy = norm.clientY - this.lastPanY;
      this.lastPanX = norm.clientX;
      this.lastPanY = norm.clientY;
      this.cb.onPanMove(dx, dy, norm.clientX, norm.clientY);
    }
  };

  public handlePointerUp = (e: PointerEvent): void => {
    const norm = this.normalizeEvent(e);

    if (norm.pointerType === 'touch') {
      const result = this.gestures.removeTouch(
        norm.pointerId,
        norm.timeStamp,
        this.cb.isTwoFingerTapUndoEnabled()
      );
      if (this.state === 'pinching') {
        if (this.gestures.getTouchCount() < 2) {
          this.cb.onPinchEnd();
          this.activePointerId = null;
          this.activePointerType = null;
          this.setState('idle');
          if (result.twoFingerTapUndo) {
            this.cb.onTwoFingerTapUndo();
          }
        }
        return;
      }
      if (result.twoFingerTapUndo) {
        this.cb.onTwoFingerTapUndo();
        return;
      }
    }

    if (this.activePointerId !== norm.pointerId) return;

    this.safeReleaseCapture(norm.pointerId);
    const prevState = this.state;
    this.activePointerId = null;
    this.activePointerType = null;
    this.setState('idle');

    if (prevState === 'drawing') {
      this.cb.onStrokeEnd(norm);
    } else if (prevState === 'erasing') {
      this.cb.onEraseEnd();
    } else if (prevState === 'selecting') {
      this.cb.onSelectEnd(norm);
    } else if (prevState === 'shaping') {
      this.cb.onShapeEnd(norm);
    } else if (prevState === 'panning') {
      this.cb.onPanEnd();
    }
  };

  public handlePointerCancel = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') {
      this.gestures.removeTouch(e.pointerId, e.timeStamp || performance.now(), false);
      if (this.state === 'pinching' && this.gestures.getTouchCount() < 2) {
        this.cb.onPinchEnd();
        this.activePointerId = null;
        this.activePointerType = null;
        this.setState('idle');
      }
    }

    if (this.activePointerId !== e.pointerId) return;

    this.safeReleaseCapture(e.pointerId);
    this.cancelActiveAction();
    this.activePointerId = null;
    this.activePointerType = null;
    this.setState('idle');
  };

  public handleLostPointerCapture = (e: PointerEvent): void => {
    if (this.activePointerId !== e.pointerId) return;
    this.cancelActiveAction();
    this.activePointerId = null;
    this.activePointerType = null;
    this.setState('idle');
  };

  public handlePointerLeave = (e: PointerEvent): void => {
    if (e.pointerType === 'pen' && this.state === 'idle') {
      this.cb.onPenLeave();
    }
  };
}
