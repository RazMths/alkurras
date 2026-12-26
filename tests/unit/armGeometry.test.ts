import { describe, expect, it } from 'vitest';
import { computeSupportArmPose, computeWritingArmPose } from '../../src/arms/ArmGeometry';

describe('ArmGeometry tip-lock and IK invariants', () => {
  const viewports = [
    { width: 360, height: 740 },
    { width: 768, height: 1024 },
    { width: 1024, height: 768 },
    { width: 1440, height: 900 },
  ];

  it('locks pen tip EXACTLY to pointer client coordinates (error === 0) across corners and handedness', () => {
    for (const vp of viewports) {
      const testPoints = [
        [0, 0],
        [vp.width, 0],
        [0, vp.height],
        [vp.width, vp.height],
        [vp.width * 0.5, vp.height * 0.5],
        [vp.width * 0.25, vp.height * 0.3],
        [vp.width * 0.78, vp.height * 0.65],
      ];

      for (const handedness of ['right', 'left'] as const) {
        for (const scale of [0.7, 1.0, 1.3]) {
          for (const [tx, ty] of testPoints) {
            const pose = computeWritingArmPose(tx, ty, {
              viewportWidth: vp.width,
              viewportHeight: vp.height,
              scale,
              handedness,
              penAngleOffsetRad: 0.04,
              elbowBiasOffset: 10,
              retraction: 0,
            });

            // Tip must match EXACTLY with ZERO lag/lerp error
            expect(Math.abs(pose.tip.x - tx)).toBeLessThan(1e-6);
            expect(Math.abs(pose.tip.y - ty)).toBeLessThan(1e-6);

            // Ensure no NaN/Infinity anywhere in joints
            for (const joint of [pose.grip, pose.wrist, pose.elbow, pose.shoulder]) {
              expect(Number.isFinite(joint.x)).toBe(true);
              expect(Number.isFinite(joint.y)).toBe(true);
            }

            // Grip must sit behind the tip along pen barrel vector
            const expectedDist = Math.hypot(pose.grip.x - pose.tip.x, pose.grip.y - pose.tip.y);
            expect(expectedDist).toBeGreaterThan(20);
          }
        }
      }
    }
  });

  it('retracts downward smoothly when idle without distorting geometry', () => {
    const active = computeWritingArmPose(500, 350, {
      viewportWidth: 1024,
      viewportHeight: 768,
      scale: 1,
      handedness: 'right',
      retraction: 0,
    });
    const idle = computeWritingArmPose(500, 350, {
      viewportWidth: 1024,
      viewportHeight: 768,
      scale: 1,
      handedness: 'right',
      retraction: 1,
    });

    expect(idle.tip.y).toBeGreaterThan(active.tip.y + 150);
  });

  it('positions supporting arm on the opposite side of the writing arm', () => {
    const rightWriter = computeSupportArmPose(1024, 768, 1, 'right', 0.8, 0.2, 0);
    expect(rightWriter.hand.x).toBeLessThan(512);

    const leftWriter = computeSupportArmPose(1024, 768, 1, 'left', 0.8, -0.2, 0);
    expect(leftWriter.hand.x).toBeGreaterThan(512);

    expect(Number.isFinite(rightWriter.elbow.x)).toBe(true);
    expect(Number.isFinite(leftWriter.elbow.y)).toBe(true);
  });
});
