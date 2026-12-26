export interface Vec2 {
  x: number;
  y: number;
}

export interface ArmPose {
  tip: Vec2; // Exact pen tip — ALWAYS locked to (clientX, clientY) with ZERO lerp
  penAngleRad: number; // Direction vector angle from tip back toward barrel end
  grip: Vec2; // Position where hand grips the pencil barrel
  wrist: Vec2; // Wrist joint
  elbow: Vec2; // Elbow joint
  shoulder: Vec2; // Anchored off bottom edge of viewport
  retraction: number; // 0 = active writing, 1 = fully retracted off-screen
  penLength: number;
  upperLength: number;
  forearmLength: number;
  isLeftHanded: boolean;
}

export interface SupportArmPose {
  shoulder: Vec2;
  elbow: Vec2;
  wrist: Vec2;
  hand: Vec2;
  handAngleRad: number;
  retraction: number;
  isLeftHanded: boolean;
}

export interface ArmGeometryConfig {
  viewportWidth: number;
  viewportHeight: number;
  scale: number; // 0.65 - 1.35
  handedness: 'right' | 'left';
  penAngleOffsetRad?: number; // Subtle natural angle smoothing (never moves tip!)
  elbowBiasOffset?: number; // Subtle smoothed elbow swing
  retraction?: number; // 0..1
}

/**
 * 2-bone analytical Inverse Kinematics solver with soft stretch limit
 * so limbs never snap, flip, or distort violently at viewport corners.
 */
export function solveTwoBoneIK(
  shoulder: Vec2,
  target: Vec2,
  len1: number,
  len2: number,
  bendSign: 1 | -1
): Vec2 {
  const dx = target.x - shoulder.x;
  const dy = target.y - shoulder.y;
  const rawDist = Math.hypot(dx, dy);
  const safeDist = Math.max(24, rawDist);

  // Softly prevent impossible compression or hard singularities
  const minReach = Math.abs(len1 - len2) + 8;
  const maxReach = len1 + len2;
  const clampedDist = Math.max(minReach, Math.min(maxReach * 0.995, safeDist));

  // Law of cosines for elbow angle offset
  const cosAngle = Math.max(
    -1,
    Math.min(1, (len1 * len1 + clampedDist * clampedDist - len2 * len2) / (2 * len1 * clampedDist))
  );
  const baseAngle = Math.atan2(dy, dx);
  const elbowAngle = baseAngle + bendSign * Math.acos(cosAngle);

  // Soft elastic stretch when target is further than natural limb length
  const stretchRatio = rawDist > maxReach ? Math.min(1.55, rawDist / maxReach) : 1;
  const effectiveLen1 = len1 * (1 + (stretchRatio - 1) * 0.85);

  return {
    x: shoulder.x + Math.cos(elbowAngle) * effectiveLen1,
    y: shoulder.y + Math.sin(elbowAngle) * effectiveLen1,
  };
}

export function writingArmScale(width: number, height: number, scale: number): number {
  return Math.max(0.72, Math.min(1.18, Math.min(width, height) / 780)) * scale;
}

export function supportArmScale(width: number, height: number, scale: number): number {
  return Math.max(0.7, Math.min(1.12, Math.min(width, height) / 780)) * scale;
}

/**
 * Computes the writing arm pose with the ironclad invariant:
 *   pose.tip.x === tipX && pose.tip.y === tipY (exact, zero lerp!)
 *
 * The pencil barrel extends backwards from the tip at `penAngleRad`,
 * the grip point is derived from the tip along the barrel,
 * the wrist connects behind the grip, and the elbow is solved via 2-bone IK
 * from a shoulder anchored outside the bottom edge of the screen.
 */
export function computeWritingArmPose(
  tipX: number,
  tipY: number,
  config: ArmGeometryConfig
): ArmPose {
  const {
    viewportWidth,
    viewportHeight,
    scale,
    handedness,
    penAngleOffsetRad = 0,
    elbowBiasOffset = 0,
    retraction = 0,
  } = config;

  const isLeft = handedness === 'left';
  const dir = isLeft ? -1 : 1; // +1 = right hand enters from bottom-right; -1 = left hand from bottom-left

  // Proportional dimensions scaled cleanly for tablet/phone/desktop
  const responsiveScale = writingArmScale(viewportWidth, viewportHeight, scale);

  const penLength = 156 * responsiveScale;
  const gripFromTip = 62 * responsiveScale;
  const wristFromGrip = 44 * responsiveScale;
  const upperLength = 210 * responsiveScale;
  const forearmLength = 198 * responsiveScale;

  // Shoulder anchored outside the bottom edge so the sleek rubber-hose arm
  // sweeps in with a playful natural cartoon bend rather than a stiff diagonal pole.
  const horizontalNorm = Math.max(0, Math.min(1, tipX / Math.max(1, viewportWidth)));
  const shoulderShift = (horizontalNorm - 0.5) * viewportWidth * 0.22;
  const shoulderBaseX = isLeft
    ? viewportWidth * 0.1 + shoulderShift
    : viewportWidth * 0.9 + shoulderShift;
  const shoulderY = viewportHeight + 115 * responsiveScale;

  // Retraction pulls the entire writing hand gracefully down/out ONLY during idle retreat
  // When writing (retraction === 0), tip stays EXACTLY at (tipX, tipY) with 0.00px error!
  const effectiveTipX = retraction === 0 ? tipX : tipX + dir * retraction * 110 * responsiveScale;
  const effectiveTipY = retraction === 0 ? tipY : tipY + retraction * 260 * responsiveScale;

  // Natural writing pen angle pointing from tip back toward writer's shoulder
  // Right-handed: barrel leans toward bottom-right (~+32° to +52°)
  // Left-handed: barrel leans toward bottom-left (~+128° to +148°)
  const basePenAngle = isLeft ? Math.PI - 0.6 : 0.6;
  const cornerTilt = (horizontalNorm - 0.5) * 0.14 * -dir;
  const penAngleRad = Math.max(
    isLeft ? 2.05 : 0.34,
    Math.min(isLeft ? 2.82 : 1.12, basePenAngle + cornerTilt + penAngleOffsetRad)
  );

  // Derive grip & wrist strictly BACKWARDS from the locked tip point
  const grip: Vec2 = {
    x: effectiveTipX + Math.cos(penAngleRad) * gripFromTip,
    y: effectiveTipY + Math.sin(penAngleRad) * gripFromTip,
  };

  const wristAngle = penAngleRad + dir * 0.56;
  const wrist: Vec2 = {
    x: grip.x + Math.cos(wristAngle) * wristFromGrip,
    y: grip.y + Math.sin(wristAngle) * wristFromGrip,
  };

  // Classic curved rubber-hose elbow bend toward the outer edge
  const bendSign: 1 | -1 = isLeft ? -1 : 1;
  const shoulder: Vec2 = { x: shoulderBaseX, y: shoulderY };
  const elbowRaw = solveTwoBoneIK(shoulder, wrist, upperLength, forearmLength, bendSign);

  // Pull elbow strongly downward/outward so the black rubber-hose arm sweeps in a playful classic curve
  const elbow: Vec2 = {
    x: elbowRaw.x + (110 * responsiveScale + elbowBiasOffset) * dir,
    y: Math.max(elbowRaw.y, wrist.y + 88 * responsiveScale) + Math.abs(elbowBiasOffset) * 0.2,
  };

  return {
    tip: { x: effectiveTipX, y: effectiveTipY },
    penAngleRad,
    grip,
    wrist,
    elbow,
    shoulder,
    retraction,
    penLength,
    upperLength,
    forearmLength,
    isLeftHanded: isLeft,
  };
}

/**
 * Computes the supporting hand pose (resting near opposite bottom edge,
 * sliding upward to gently steady/move the paper during deliberate scroll/pan/pinch).
 */
export function computeSupportArmPose(
  viewportWidth: number,
  viewportHeight: number,
  scale: number,
  handedness: 'right' | 'left',
  activityAmount: number, // 0 = idle resting, 1 = actively moving paper
  scrollOffsetY: number, // subtle vertical shift with scroll motion (-1..1)
  retraction: number // 0 = visible, 1 = tucked away
): SupportArmPose {
  const isLeft = handedness === 'left';
  // Supporting arm is ALWAYS on the opposite side of the writing arm
  const supportOnRight = isLeft;
  const dir = supportOnRight ? 1 : -1;

  const responsiveScale = supportArmScale(viewportWidth, viewportHeight, scale);

  const shoulder: Vec2 = {
    x: supportOnRight ? viewportWidth * 0.86 : viewportWidth * 0.14,
    y: viewportHeight + 130 * responsiveScale,
  };

  const idleY = viewportHeight - 52 * responsiveScale;
  const activeY = viewportHeight * 0.64 + scrollOffsetY * 36 * responsiveScale;
  const targetY =
    idleY +
    (activeY - idleY) * activityAmount +
    retraction * 185 * responsiveScale;

  const idleX = supportOnRight ? viewportWidth * 0.77 : viewportWidth * 0.23;
  const activeX = supportOnRight ? viewportWidth * 0.74 : viewportWidth * 0.26;
  const hand: Vec2 = {
    x: idleX + (activeX - idleX) * activityAmount + dir * retraction * 60 * responsiveScale,
    y: targetY,
  };

  const wrist: Vec2 = {
    x: hand.x + dir * 14 * responsiveScale,
    y: hand.y + 42 * responsiveScale,
  };

  const elbow = solveTwoBoneIK(
    shoulder,
    wrist,
    185 * responsiveScale,
    170 * responsiveScale,
    supportOnRight ? 1 : -1
  );
  // Ensure the supporting elbow always curves gracefully below/outside (classic rubber-hose L curve)
  const naturalElbow = {
    x: supportOnRight
      ? Math.max(elbow.x, wrist.x + 48 * responsiveScale)
      : Math.min(elbow.x, wrist.x - 48 * responsiveScale),
    y: Math.max(elbow.y, wrist.y + 52 * responsiveScale),
  };

  const handAngleRad = supportOnRight ? -0.22 : 0.22;

  return {
    shoulder,
    elbow: naturalElbow,
    wrist,
    hand,
    handAngleRad,
    retraction,
    isLeftHanded: isLeft,
  };
}

/** Builds a tapered sleeve around the shoulder-to-wrist curve. */
export function buildSleevePath(shoulder: Vec2, elbow: Vec2, wrist: Vec2, scale: number): string {
  const upper = {
    x: shoulder.x * 0.25 + elbow.x * 0.75,
    y: shoulder.y * 0.25 + elbow.y * 0.75,
  };
  const lower = {
    x: wrist.x * 0.28 + elbow.x * 0.72,
    y: wrist.y * 0.28 + elbow.y * 0.72,
  };
  const offset = (point: Vec2, from: Vec2, to: Vec2, width: number) => {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const distance = Math.max(1, Math.hypot(dx, dy));
    return `${(point.x - dy * width * scale / distance).toFixed(1)} ${(point.y + dx * width * scale / distance).toFixed(1)}`;
  };

  const points = (side: number) => [
    offset(shoulder, shoulder, upper, 24 * side),
    offset(upper, shoulder, lower, 21 * side),
    offset(lower, upper, wrist, 15 * side),
    offset(wrist, lower, wrist, 10 * side),
  ];
  const [start, bend1, bend2, end] = points(1);
  const [backStart, backBend1, backBend2, backEnd] = points(-1);
  return `M ${start} C ${bend1}, ${bend2}, ${end} L ${backEnd} C ${backBend2}, ${backBend1}, ${backStart} Z`;
}
