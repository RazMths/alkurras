import { useEffect, useRef } from 'react';
import { ArmSettings, ToolId } from '../types';
import { buildSleevePath, computeSupportArmPose, computeWritingArmPose, supportArmScale, writingArmScale } from './ArmGeometry';

export interface ArmEventSignal {
  /** Imperative controller attached by CanvasEngine/App so arms update at 60fps via rAF with ZERO React re-renders. */
  notifyWriting(clientX: number, clientY: number, isHover?: boolean, pressure?: number): void;
  notifyWritingEnd(): void;
  notifySupportActivity(deltaY: number): void;
  notifyToolChange(tool: ToolId): void;
  /** Debug getter for automated geometry tests verifying tip lock <= 1px */
  getLastRenderedTip(): { x: number; y: number; visible: boolean } | null;
}

interface CartoonArmsOverlayProps {
  settings: ArmSettings;
  activeTool: ToolId;
  activeColor: string;
  controllerRef: React.MutableRefObject<ArmEventSignal | null>;
  simplified?: boolean;
}

export function CartoonArmsOverlay({
  settings,
  activeTool,
  activeColor,
  controllerRef,
  simplified = false,
}: CartoonArmsOverlayProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const writingGroupRef = useRef<SVGGElement | null>(null);
  const armOuterRef = useRef<SVGPathElement | null>(null);
  const handBackGroupRef = useRef<SVGGElement | null>(null);
  const handFrontGroupRef = useRef<SVGGElement | null>(null);
  const penGroupRef = useRef<SVGGElement | null>(null);

  const supportGroupRef = useRef<SVGGElement | null>(null);
  const supportArmOuterRef = useRef<SVGPathElement | null>(null);
  const supportHandRef = useRef<SVGGElement | null>(null);

  const settingsRef = useRef(settings);
  const simplifiedRef = useRef(simplified);
  const requestSyncRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    settingsRef.current = settings;
    requestSyncRef.current?.();
  }, [settings]);

  useEffect(() => {
    simplifiedRef.current = simplified;
    requestSyncRef.current?.();
  }, [simplified]);

  useEffect(() => {
    let rafId: number | null = null;
    let idleTimer: number | null = null;
    let vw = window.innerWidth;
    let vh = window.innerHeight;
    let tipX = window.innerWidth * 0.62;
    let tipY = window.innerHeight * 0.56;
    let isWriting = false;
    let isHovering = false;
    let lastWriteTime = 0;
    let lastFrameTime = 0;
    let contactPressure = 0.5;
    let sweep = 0;
    let presence = 0;

    let smoothedAngleOffset = 0;
    let smoothedElbowBias = 0;
    let retraction = 1;
    let lastRenderedTip: { x: number; y: number; visible: boolean } | null = null;

    let supportActivity = 0;
    let supportScrollNorm = 0;
    let lastSupportTime = 0;

    const scheduleFrame = () => {
      if (idleTimer !== null) {
        window.clearTimeout(idleTimer);
        idleTimer = null;
      }
      if (rafId === null) {
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    const renderFrame = (now: number) => {
      rafId = null;
      const cfg = settingsRef.current;
      const svg = svgRef.current;
      if (!svg) return;

      if (!cfg.enabled) {
        lastRenderedTip = { x: tipX, y: tipY, visible: false };
        return;
      }
      svg.setAttribute('data-tip-x', tipX.toFixed(2));
      svg.setAttribute('data-tip-y', tipY.toFixed(2));

      const idleElapsed = now - lastWriteTime;
      const shouldBeActive = isWriting || isHovering || (lastWriteTime > 0 && idleElapsed < cfg.idleTimeoutMs);
      const targetRetraction = shouldBeActive ? 0 : 1;

      const reducedMotion = cfg.reducedMotion || simplifiedRef.current;
      const dt = lastFrameTime ? Math.min(32, Math.max(1, now - lastFrameTime)) : 16;
      lastFrameTime = now;
      const ease = (duration: number) => reducedMotion ? 1 : 1 - Math.exp(-dt / duration);

      if (shouldBeActive) {
        retraction = 0;
      } else {
        retraction += (1 - retraction) * ease(84);
        if (retraction > 0.98) retraction = 1;
      }

      // Pressure and horizontal travel drive the wrist around the anchored tip.
      sweep *= 1 - ease(58);
      if (Math.abs(sweep) < 0.01) sweep = 0;
      const side = cfg.handedness === 'left' ? -1 : 1;
      const angleTarget = isWriting ? side * (0.11 * contactPressure - 0.035) + sweep * 0.1 : 0;
      const elbowTarget = isWriting ? side * sweep * 24 : 0;
      smoothedAngleOffset += (angleTarget - smoothedAngleOffset) * ease(38);
      smoothedElbowBias += (elbowTarget - smoothedElbowBias) * ease(58);

      const presenceTarget = shouldBeActive ? (isHovering ? 0.66 : 1) : 0;
      presence += (presenceTarget - presence) * ease(presenceTarget > presence ? 26 : 94);
      if (Math.abs(presenceTarget - presence) < 0.015) presence = presenceTarget;
      const writingVisible = retraction < 1;
      const wg = writingGroupRef.current;
      if (wg) wg.style.opacity = String(writingVisible ? cfg.opacity * presence : 0);
      lastRenderedTip = { x: tipX, y: tipY, visible: writingVisible };

      if (writingVisible) {
        const pose = computeWritingArmPose(tipX, tipY, {
          viewportWidth: vw,
          viewportHeight: vh,
          scale: cfg.scale,
          handedness: cfg.handedness,
          penAngleOffsetRad: smoothedAngleOffset,
          elbowBiasOffset: smoothedElbowBias,
          retraction,
        });
        const scale = writingArmScale(vw, vh, cfg.scale);
        const deg = (pose.penAngleRad * 180) / Math.PI;
        const flipY = pose.isLeftHanded ? -scale : scale;
        const grip = `translate(${pose.grip.x}, ${pose.grip.y}) rotate(${deg}) scale(${scale}, ${flipY})`;

        armOuterRef.current?.setAttribute('d', buildSleevePath(pose.shoulder, pose.elbow, pose.wrist, scale));
        penGroupRef.current?.setAttribute(
          'transform',
          `translate(${pose.tip.x}, ${pose.tip.y}) rotate(${deg}) scale(${scale})`
        );
        handBackGroupRef.current?.setAttribute('transform', grip);
        handFrontGroupRef.current?.setAttribute('transform', grip);
      }

      const supportDeadline = lastSupportTime + Math.max(550, cfg.idleTimeoutMs);
      const supportTarget = lastSupportTime > 0 && now < supportDeadline ? 1 : 0;
      const supportSpeed = ease(supportTarget ? 58 : 110);
      supportActivity += (supportTarget - supportActivity) * supportSpeed;
      if (Math.abs(supportTarget - supportActivity) < 0.01) supportActivity = supportTarget;
      supportScrollNorm *= 1 - ease(135);
      if (Math.abs(supportScrollNorm) < 0.02 || supportActivity === 0) supportScrollNorm = 0;

      const sg = supportGroupRef.current;
      if (sg) sg.style.opacity = String(cfg.opacity * supportActivity);

      if (supportActivity > 0) {
        const pose = computeSupportArmPose(
          vw, vh, cfg.scale, cfg.handedness, supportActivity, supportScrollNorm, 1 - supportActivity
        );
        const scale = supportArmScale(vw, vh, cfg.scale);
        const deg = (pose.handAngleRad * 180) / Math.PI;
        const flipX = pose.isLeftHanded ? -scale : scale;
        supportArmOuterRef.current?.setAttribute('d', buildSleevePath(pose.shoulder, pose.elbow, pose.wrist, scale));
        supportHandRef.current?.setAttribute(
          'transform',
          `translate(${pose.hand.x}, ${pose.hand.y}) rotate(${deg}) scale(${flipX}, ${scale})`
        );
      }

      if (
        retraction !== targetRetraction ||
        (writingVisible && (presence !== presenceTarget || sweep !== 0)) ||
        (writingVisible && Math.abs(angleTarget - smoothedAngleOffset) > 0.001) ||
        (writingVisible && Math.abs(elbowTarget - smoothedElbowBias) > 0.1) ||
        supportActivity !== supportTarget ||
        supportScrollNorm !== 0
      ) {
        scheduleFrame();
      } else {
        // Wake for the retreat only when an idle deadline expires.
        const writingDeadline = shouldBeActive && !isWriting && !isHovering
          ? lastWriteTime + cfg.idleTimeoutMs
          : Infinity;
        const deadline = Math.min(writingDeadline, supportTarget ? supportDeadline : Infinity);
        if (Number.isFinite(deadline)) {
          idleTimer = window.setTimeout(scheduleFrame, Math.max(0, deadline - performance.now()));
        }
      }
    };

    const controller: ArmEventSignal = {
      notifyWriting(clientX: number, clientY: number, isHover = false, pressure = 0.5) {
        const now = performance.now();
        if (isWriting && !isHover && now - lastWriteTime < 60) {
          const travel = (clientX - tipX) / Math.max(4, now - lastWriteTime);
          sweep = Math.max(-1, Math.min(1, sweep + travel * 0.24));
        }
        contactPressure = pressure;
        tipX = clientX;
        tipY = clientY;
        isWriting = !isHover;
        isHovering = isHover;
        lastWriteTime = now;
        if (settingsRef.current.enabled) {
          retraction = 0;
          scheduleFrame();
        }
      },
      notifyWritingEnd() {
        if (!isWriting && !isHovering) return;
        isWriting = false;
        isHovering = false;
        lastWriteTime = performance.now();
        scheduleFrame();
      },
      notifySupportActivity(deltaY: number) {
        if (!settingsRef.current.enabled) return;
        lastSupportTime = performance.now();
        supportScrollNorm = Math.max(-1, Math.min(1, supportScrollNorm + deltaY * 0.008));
        scheduleFrame();
      },
      notifyToolChange() {
        scheduleFrame();
      },
      getLastRenderedTip() {
        return lastRenderedTip ? { ...lastRenderedTip } : null;
      },
    };

    controllerRef.current = controller;
    requestSyncRef.current = scheduleFrame;

    const handleResize = () => {
      vw = window.innerWidth;
      vh = window.innerHeight;
      scheduleFrame();
    };
    window.addEventListener('resize', handleResize);
    handleResize();

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (idleTimer !== null) window.clearTimeout(idleTimer);
      window.removeEventListener('resize', handleResize);
      requestSyncRef.current = null;
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
    };
  }, [controllerRef]);

  const marker = settings.showAccessory && activeTool === 'highlighter';
  const eraser = settings.showAccessory && activeTool === 'eraser';
  const pencil = activeTool === 'pencil';

  return (
    <svg
      ref={svgRef}
      className="arms-overlay"
      aria-hidden="true"
      focusable="false"
      data-testid="cartoon-arms-overlay"
      style={{ display: settings.enabled ? 'block' : 'none' }}
    >
      <defs>
        <linearGradient id="ak-sleeve" x1="0" x2="0.75" y1="0" y2="1">
          <stop stopColor="#61414d" />
          <stop offset="1" stopColor="#281921" />
        </linearGradient>
      </defs>
      <g ref={supportGroupRef} style={{ opacity: 0 }}>
        <path ref={supportArmOuterRef} fill="url(#ak-sleeve)" stroke="#30212a" strokeWidth="1.5" />
        <g ref={supportHandRef} stroke="#30212a" strokeWidth="2.5" strokeLinejoin="round">
          <path
            d="M-24 41 L-25 22 Q-37 16 -37 8 Q-36 3 -30 5 L-19 11
               L-24 -11 Q-25 -17 -20 -18 Q-15 -19 -13 -13 L-8 1
               L-9 -21 Q-9 -27 -4 -27 Q2 -27 2 -21 L4 -1
               L7 -19 Q8 -25 13 -24 Q18 -23 17 -17 L15 3
               L20 -10 Q22 -16 27 -14 Q31 -12 29 -6 L23 20 Q20 31 10 36 L8 43 Z"
            fill="#fff6ea"
          />
          <path d="M-15 17 Q-6 11 2 16" fill="none" stroke="#ae8085" strokeLinecap="round" />
          <path d="M-25 33 L10 35 L5 49 L-28 46 Z" fill="#b51e3f" />
        </g>
      </g>

      <g ref={writingGroupRef} style={{ opacity: 0 }}>
        <path ref={armOuterRef} fill="url(#ak-sleeve)" stroke="#30212a" strokeWidth="1.5" />

        <g ref={handBackGroupRef} stroke="#30212a" strokeWidth="2.5" strokeLinejoin="round">
          <path
            d="M-19 3 Q-20 -6 -10 -13 L3 -19 Q17 -25 26 -14
               L40 7 Q46 16 38 24 L23 33 Q14 35 7 27 L-13 16 Q-21 12 -19 3 Z"
            fill="#edcdd0"
          />
        </g>

        <g ref={penGroupRef} data-testid="arm-tool" strokeLinejoin="round">
          <path
            d={eraser ? 'M0 0 L9 -10 H87 L98 0 L87 10 H9 Z' : marker
              ? 'M0 0 L12 -8 H30 L32 7 H10 Z'
              : 'M0 0 L24 -6.5 L24 6.5 Z'}
            fill={eraser ? '#e897a7' : pencil ? '#e6b98d' : activeColor}
            stroke="#30212a"
            strokeWidth="1.6"
          />
          {!eraser && (
            <path
              d={marker ? 'M24 -10 H104 L112 -5 V5 L104 10 H24 Z'
                : 'M23 -6.5 H115 L123 -3 V3 L115 6.5 H23 Z'}
              fill={marker ? activeColor : '#b51e3f'}
              stroke="#30212a"
              strokeWidth="2"
            />
          )}
          {!eraser && (
            <path d="M92 -3 H112" stroke="#fff6ea" strokeWidth="2" strokeLinecap="round" />
          )}
        </g>

        <g ref={handFrontGroupRef} stroke="#30212a" strokeWidth="2.5" strokeLinejoin="round">
          <path
            d="M-16 -1 Q-21 -7 -15 -12 Q-9 -18 -1 -13 L13 -5
               Q20 -6 26 -2 L39 12 L27 27 Q18 32 9 25 L-2 16
               Q-14 19 -17 12 Q-20 7 -11 4 L-2 2 Z"
            fill="#fff6ea"
          />
          <path d="M-2 2 Q6 1 11 8" fill="none" stroke="#ae8085" strokeLinecap="round" />
          <path d="M27 6 L45 15 L42 28 L27 35 L19 24 Z" fill="#b51e3f" />
        </g>
      </g>
    </svg>
  );
}
