export interface TouchPoint {
  id: number;
  x: number;
  y: number;
  startX: number;
  startY: number;
  startTime: number;
}

export interface PinchFrame {
  centerX: number;
  centerY: number;
  prevCenterX: number;
  prevCenterY: number;
  scaleFactor: number;
  distance: number;
  panDeltaX: number;
  panDeltaY: number;
}

export const TWO_FINGER_TAP_MAX_DURATION_MS = 260;
export const TWO_FINGER_TAP_MAX_MOVE_PX = 14;

/**
 * Tracks multi-touch gestures (two-finger pan/pinch-zoom and optional two-finger tap undo).
 * Strictly distinguishes pinch/pan motion from taps so panning never triggers undo.
 */
export class GestureManager {
  private touches = new Map<number, TouchPoint>();
  private prevMidX = 0;
  private prevMidY = 0;
  private prevDist = 0;
  private gestureMoved = false;
  private gestureStartTime = 0;
  private peakTouchCount = 0;

  getTouchCount(): number {
    return this.touches.size;
  }

  hasMoved(): boolean {
    return this.gestureMoved;
  }

  addTouch(id: number, x: number, y: number, time = performance.now()): boolean {
    this.touches.set(id, { id, x, y, startX: x, startY: y, startTime: time });
    if (this.touches.size === 1) {
      this.gestureMoved = false;
      this.gestureStartTime = time;
      this.peakTouchCount = 1;
    } else if (this.touches.size > this.peakTouchCount) {
      this.peakTouchCount = this.touches.size;
    }

    if (this.touches.size === 2) {
      const pair = this.getTwoPoints();
      if (pair) {
        const [a, b] = pair;
        this.prevMidX = (a.x + b.x) / 2;
        this.prevMidY = (a.y + b.y) / 2;
        this.prevDist = Math.hypot(b.x - a.x, b.y - a.y);
        return true; // Entered pinch/two-finger mode
      }
    }
    return false;
  }

  updateTouch(id: number, x: number, y: number): PinchFrame | null {
    const pt = this.touches.get(id);
    if (!pt) return null;
    pt.x = x;
    pt.y = y;

    const movedDist = Math.hypot(x - pt.startX, y - pt.startY);
    if (movedDist > TWO_FINGER_TAP_MAX_MOVE_PX) {
      this.gestureMoved = true;
    }

    if (this.touches.size >= 2) {
      const pair = this.getTwoPoints();
      if (!pair) return null;
      const [a, b] = pair;
      const centerX = (a.x + b.x) / 2;
      const centerY = (a.y + b.y) / 2;
      const distance = Math.hypot(b.x - a.x, b.y - a.y);
      const scaleFactor = this.prevDist > 12 ? distance / this.prevDist : 1;
      const panDeltaX = centerX - this.prevMidX;
      const panDeltaY = centerY - this.prevMidY;

      if (Math.abs(distance - this.prevDist) > 6 || Math.hypot(panDeltaX, panDeltaY) > 3) {
        this.gestureMoved = true;
      }

      const frame: PinchFrame = {
        centerX,
        centerY,
        prevCenterX: this.prevMidX,
        prevCenterY: this.prevMidY,
        scaleFactor,
        distance,
        panDeltaX,
        panDeltaY,
      };

      this.prevMidX = centerX;
      this.prevMidY = centerY;
      this.prevDist = distance;
      return frame;
    }

    return null;
  }

  /**
   * Removes a touch. Returns { twoFingerTapUndo: true } ONLY when exactly 2 fingers
   * touched down and lifted quickly with minimal movement (never after pan/pinch).
   */
  removeTouch(
    id: number,
    time = performance.now(),
    allowTwoFingerTapUndo = false
  ): { twoFingerTapUndo: boolean } {
    this.touches.delete(id);
    if (this.touches.size === 0) {
      const duration = time - this.gestureStartTime;
      const isTwoFingerTap =
        allowTwoFingerTapUndo &&
        this.peakTouchCount === 2 &&
        !this.gestureMoved &&
        duration <= TWO_FINGER_TAP_MAX_DURATION_MS;

      this.prevDist = 0;
      this.gestureMoved = false;
      this.peakTouchCount = 0;
      return { twoFingerTapUndo: isTwoFingerTap };
    }
    return { twoFingerTapUndo: false };
  }

  reset(): void {
    this.touches.clear();
    this.prevDist = 0;
    this.prevMidX = 0;
    this.prevMidY = 0;
    this.gestureMoved = false;
    this.peakTouchCount = 0;
  }

  private getTwoPoints(): [TouchPoint, TouchPoint] | null {
    const it = this.touches.values();
    const a = it.next().value;
    const b = it.next().value;
    if (!a || !b) return null;
    return [a, b];
  }
}
