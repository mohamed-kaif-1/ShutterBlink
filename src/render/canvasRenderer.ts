import {
  GAP_END_X,
  GAP_START_X,
  JIGGLE_COOLDOWN_MS,
  JIGGLE_SHOULDER_HALF_WIDTH,
  RUNNER_CORE_HALF_WIDTH,
  SCRAMBLE_DURATION_MS,
  SIGHTLINE_X,
} from '../engine/constants';
import type { MatchState, ReplayFrame, RunnerAction, ShotOutcome } from '../engine/types';
import type { EffectsState } from './effects';

const BG_NAVY = '#070B14';
const C9_BLUE = '#00AEEF';
const HIT_CYAN = '#00F0FF';
const BAIT_AMBER = '#FFB800';
const OVERHEAT_CRIMSON = '#FF3366';

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawTacticalGrid(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  floorY: number,
  ceilingY: number,
): void {
  ctx.save();
  ctx.strokeStyle = 'rgba(0, 174, 239, 0.06)';
  ctx.lineWidth = 1;

  const stepX = Math.max(48, Math.round(width / 16));
  for (let x = stepX; x < width; x += stepX) {
    ctx.beginPath();
    ctx.moveTo(x, ceilingY);
    ctx.lineTo(x, floorY);
    ctx.stroke();
  }

  const stepY = Math.max(40, Math.round((floorY - ceilingY) / 6));
  for (let y = ceilingY; y <= floorY; y += stepY) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  // Floor horizon & perspective lines
  const floorGrad = ctx.createLinearGradient(0, floorY, 0, height);
  floorGrad.addColorStop(0, '#0B1324');
  floorGrad.addColorStop(1, '#050810');
  ctx.fillStyle = floorGrad;
  ctx.fillRect(0, floorY, width, height - floorY);

  ctx.strokeStyle = 'rgba(0, 174, 239, 0.25)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, floorY);
  ctx.lineTo(width, floorY);
  ctx.stroke();
  ctx.restore();
}

function drawArenaZones(
  ctx: CanvasRenderingContext2D,
  width: number,
  floorY: number,
  ceilingY: number,
): void {
  const gapStartPx = GAP_START_X * width;
  const gapEndPx = GAP_END_X * width;

  // Central Shutter Gap corridor backdrop
  const gapGrad = ctx.createLinearGradient(0, ceilingY, 0, floorY);
  gapGrad.addColorStop(0, 'rgba(0, 174, 239, 0.05)');
  gapGrad.addColorStop(0.55, 'rgba(0, 240, 255, 0.04)');
  gapGrad.addColorStop(1, 'rgba(0, 174, 239, 0.10)');
  ctx.fillStyle = gapGrad;
  ctx.fillRect(gapStartPx, ceilingY, gapEndPx - gapStartPx, floorY - ceilingY);

  // Overhead shutter housing & slats
  ctx.save();
  ctx.fillStyle = '#0B1220';
  ctx.fillRect(0, 0, width, ceilingY);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(gapStartPx, ceilingY);
  ctx.lineTo(gapEndPx, ceilingY);
  ctx.stroke();

  // Left Cover Bulkhead
  const wallGrad = ctx.createLinearGradient(0, ceilingY, gapStartPx, floorY);
  wallGrad.addColorStop(0, '#101A2E');
  wallGrad.addColorStop(1, '#090F1D');
  ctx.fillStyle = wallGrad;
  ctx.fillRect(0, ceilingY, gapStartPx, floorY - ceilingY);

  // Diagonal hazard edge strip on left cover lip
  ctx.save();
  ctx.beginPath();
  ctx.rect(gapStartPx - 16, ceilingY, 16, floorY - ceilingY);
  ctx.clip();
  ctx.fillStyle = 'rgba(0, 174, 239, 0.16)';
  for (let y = ceilingY - 32; y < floorY + 32; y += 22) {
    ctx.beginPath();
    ctx.moveTo(gapStartPx - 16, y);
    ctx.lineTo(gapStartPx, y + 12);
    ctx.lineTo(gapStartPx, y + 20);
    ctx.lineTo(gapStartPx - 16, y + 8);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Crisp edge border on left cover
  ctx.strokeStyle = 'rgba(0, 174, 239, 0.55)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(gapStartPx, ceilingY);
  ctx.lineTo(gapStartPx, floorY);
  ctx.stroke();

  // Right Safe Zone
  const safeGrad = ctx.createLinearGradient(gapEndPx, ceilingY, width, floorY);
  safeGrad.addColorStop(0, 'rgba(0, 240, 255, 0.12)');
  safeGrad.addColorStop(0.25, '#0C1829');
  safeGrad.addColorStop(1, '#080E1A');
  ctx.fillStyle = safeGrad;
  ctx.fillRect(gapEndPx, ceilingY, width - gapEndPx, floorY - ceilingY);

  // Safe zone glowing vertical entry gate
  ctx.save();
  ctx.shadowColor = HIT_CYAN;
  ctx.shadowBlur = 14;
  ctx.strokeStyle = HIT_CYAN;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(gapEndPx, ceilingY);
  ctx.lineTo(gapEndPx, floorY);
  ctx.stroke();
  ctx.restore();

  // Zone stencil labels
  const labelSize = Math.max(11, Math.round(width * 0.011));
  ctx.font = `700 ${labelSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(148, 163, 184, 0.45)';
  ctx.fillText('COVER // STAGING', gapStartPx * 0.5, floorY - 16);

  ctx.fillStyle = 'rgba(0, 174, 239, 0.58)';
  ctx.fillText('SHUTTER GAP', (gapStartPx + gapEndPx) * 0.5, floorY + 24);

  ctx.fillStyle = 'rgba(0, 240, 255, 0.72)';
  ctx.fillText('SAFE ZONE', gapEndPx + (width - gapEndPx) * 0.5, floorY - 16);

  // Floor threshold markers
  ctx.strokeStyle = 'rgba(0, 174, 239, 0.25)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(gapStartPx, floorY);
  ctx.lineTo(gapStartPx, floorY + 18);
  ctx.moveTo(gapEndPx, floorY);
  ctx.lineTo(gapEndPx, floorY + 18);
  ctx.stroke();

  ctx.restore();
}

function drawSightline(
  ctx: CanvasRenderingContext2D,
  width: number,
  floorY: number,
  ceilingY: number,
  timeRemainingMs: number,
  anchorAmmo: number,
  scrambleAlpha: number,
): void {
  const sightX = SIGHTLINE_X * width;
  const torsoY = floorY - (floorY - ceilingY) * 0.34;
  const urgent = timeRemainingMs < 2500;
  const pulseSpeed = urgent ? 0.018 : 0.006;
  const pulse = 0.5 + 0.5 * Math.sin(timeRemainingMs * pulseSpeed);

  ctx.save();
  const baseColor = anchorAmmo > 0 ? C9_BLUE : OVERHEAT_CRIMSON;
  const glowAlpha = anchorAmmo > 0 ? 0.28 + pulse * 0.28 : 0.18;

  // Wide outer laser halo
  ctx.strokeStyle = anchorAmmo > 0
    ? `rgba(0, 174, 239, ${glowAlpha.toFixed(3)})`
    : 'rgba(255, 51, 102, 0.22)';
  ctx.lineWidth = 10 + pulse * 4;
  ctx.beginPath();
  ctx.moveTo(sightX, ceilingY);
  ctx.lineTo(sightX, floorY);
  ctx.stroke();

  // Sharp core sightline
  ctx.shadowColor = baseColor;
  ctx.shadowBlur = anchorAmmo > 0 ? 16 : 8;
  ctx.strokeStyle = anchorAmmo > 0 ? '#7CE0FF' : OVERHEAT_CRIMSON;
  ctx.lineWidth = 2;
  ctx.setLineDash(anchorAmmo > 0 ? [] : [8, 8]);
  ctx.beginPath();
  ctx.moveTo(sightX, ceilingY);
  ctx.lineTo(sightX, floorY);
  ctx.stroke();
  ctx.setLineDash([]);

  // Center tactical reticle diamond at torso height
  const r = 16 + pulse * 3;
  ctx.strokeStyle = baseColor;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(sightX, torsoY - r);
  ctx.lineTo(sightX + r, torsoY);
  ctx.lineTo(sightX, torsoY + r);
  ctx.lineTo(sightX - r, torsoY);
  ctx.closePath();
  ctx.stroke();

  // Inner crosshair ticks
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(sightX - 8, torsoY);
  ctx.lineTo(sightX - 3, torsoY);
  ctx.moveTo(sightX + 3, torsoY);
  ctx.lineTo(sightX + 8, torsoY);
  ctx.moveTo(sightX, torsoY - 8);
  ctx.lineTo(sightX, torsoY - 3);
  ctx.moveTo(sightX, torsoY + 3);
  ctx.lineTo(sightX, torsoY + 8);
  ctx.stroke();

  // Optic-scramble glitch ring when Holo-Decoy triggers
  if (scrambleAlpha > 0.01) {
    const ringRadius = 26 + (1 - scrambleAlpha) * 58;
    ctx.strokeStyle = `rgba(168, 85, 247, ${(scrambleAlpha * 0.85).toFixed(3)})`;
    ctx.lineWidth = 3;
    ctx.setLineDash([10, 6]);
    ctx.beginPath();
    ctx.arc(sightX, torsoY, ringRadius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = `rgba(0, 240, 255, ${(scrambleAlpha * 0.65).toFixed(3)})`;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 8]);
    ctx.beginPath();
    ctx.arc(sightX, torsoY, ringRadius * 0.72, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Horizontal glitch interference bars around sightline
    for (let i = 0; i < 5; i++) {
      const offsetY = torsoY + (i - 2) * 28;
      const barW = (30 + (i % 2) * 24) * scrambleAlpha;
      ctx.fillStyle = `rgba(0, 240, 255, ${(scrambleAlpha * 0.35).toFixed(3)})`;
      ctx.fillRect(sightX - barW * 0.5, offsetY, barW, 2.5);
    }
  }

  ctx.restore();
}

function drawRunnerSilhouette(
  ctx: CanvasRenderingContext2D,
  width: number,
  floorY: number,
  ceilingY: number,
  runnerX: number,
  action: RunnerAction,
): void {
  const arenaH = floorY - ceilingY;
  const figH = Math.min(arenaH * 0.52, width * 0.14);
  const cx = runnerX * width;

  ctx.save();

  if (action === 'IDLE') {
    // Tucked crouched silhouette behind left cover edge
    const crouchH = figH * 0.68;
    const bodyW = figH * 0.36;
    const topY = floorY - crouchH;

    ctx.fillStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.7)';
    ctx.lineWidth = 2;

    // Crouched legs/torso polygon
    ctx.beginPath();
    ctx.moveTo(cx - bodyW * 0.55, floorY);
    ctx.lineTo(cx - bodyW * 0.45, topY + crouchH * 0.32);
    ctx.lineTo(cx + bodyW * 0.2, topY + crouchH * 0.22);
    ctx.lineTo(cx + bodyW * 0.45, topY + crouchH * 0.58);
    ctx.lineTo(cx + bodyW * 0.28, floorY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Tucked helmet
    ctx.beginPath();
    ctx.arc(cx + bodyW * 0.05, topY + crouchH * 0.18, figH * 0.11, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (action === 'JIGGLE_BAIT') {
    // Distinct leaned shoulder-peek silhouette extending to leading edge
    const shoulderEdgePx = (runnerX + JIGGLE_SHOULDER_HALF_WIDTH) * width;
    const torsoW = Math.max(24, (shoulderEdgePx - cx) * 1.15);
    const leanH = figH * 0.86;
    const topY = floorY - leanH;

    ctx.shadowColor = BAIT_AMBER;
    ctx.shadowBlur = 14;
    ctx.fillStyle = 'rgba(255, 184, 0, 0.22)';
    ctx.strokeStyle = BAIT_AMBER;
    ctx.lineWidth = 2.5;

    // Anchored back leg + leaned forward shoulder/arm silhouette
    ctx.beginPath();
    ctx.moveTo(cx - torsoW * 0.65, floorY);
    ctx.lineTo(cx - torsoW * 0.3, topY + leanH * 0.3);
    ctx.lineTo(shoulderEdgePx, topY + leanH * 0.26);
    ctx.lineTo(shoulderEdgePx - 4, topY + leanH * 0.52);
    ctx.lineTo(cx + torsoW * 0.12, topY + leanH * 0.62);
    ctx.lineTo(cx - torsoW * 0.1, floorY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Head leaned slightly behind shoulder edge
    ctx.beginPath();
    ctx.arc(cx + torsoW * 0.18, topY + leanH * 0.15, figH * 0.11, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Colorblind-safe amber double-chevron bait accent at shoulder tip
    ctx.strokeStyle = '#FFE082';
    ctx.lineWidth = 2;
    const chevY = topY + leanH * 0.39;
    ctx.beginPath();
    ctx.moveTo(shoulderEdgePx + 6, chevY - 8);
    ctx.lineTo(shoulderEdgePx + 13, chevY);
    ctx.lineTo(shoulderEdgePx + 6, chevY + 8);
    ctx.stroke();
  } else {
    // FULL_SWING: Full-body forward sprint pose + cyan/white motion trail streaks
    const gapStartPx = GAP_START_X * width;
    const trailLen = Math.max(0, cx - gapStartPx);

    // Motion trail streaks across the gap
    if (trailLen > 8) {
      for (let i = 0; i < 4; i++) {
        const yPos = floorY - figH * (0.22 + i * 0.19);
        const grad = ctx.createLinearGradient(gapStartPx, yPos, cx, yPos);
        grad.addColorStop(0, 'rgba(0, 240, 255, 0)');
        grad.addColorStop(0.65, 'rgba(0, 240, 255, 0.28)');
        grad.addColorStop(1, 'rgba(255, 255, 255, 0.72)');
        ctx.strokeStyle = grad;
        ctx.lineWidth = 3 - (i % 2);
        ctx.beginPath();
        ctx.moveTo(Math.max(gapStartPx, cx - Math.min(trailLen, width * 0.18)), yPos);
        ctx.lineTo(cx - 8, yPos);
        ctx.stroke();
      }
    }

    const coreHalfPx = RUNNER_CORE_HALF_WIDTH * width;
    const topY = floorY - figH;

    // Subtle core hitbox column indicator
    ctx.fillStyle = 'rgba(0, 240, 255, 0.08)';
    ctx.fillRect(cx - coreHalfPx * 0.45, topY + figH * 0.15, coreHalfPx * 0.9, figH * 0.72);

    ctx.shadowColor = HIT_CYAN;
    ctx.shadowBlur = 18;
    ctx.fillStyle = 'rgba(0, 240, 255, 0.28)';
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 2.5;

    // Forward sprint torso + striding legs
    ctx.beginPath();
    ctx.moveTo(cx - figH * 0.28, floorY);
    ctx.lineTo(cx - figH * 0.08, floorY - figH * 0.36);
    ctx.lineTo(cx - figH * 0.16, topY + figH * 0.28);
    ctx.lineTo(cx + figH * 0.22, topY + figH * 0.22);
    ctx.lineTo(cx + figH * 0.26, floorY - figH * 0.42);
    ctx.lineTo(cx + figH * 0.32, floorY);
    ctx.lineTo(cx + figH * 0.16, floorY);
    ctx.lineTo(cx + figH * 0.05, floorY - figH * 0.32);
    ctx.lineTo(cx - figH * 0.14, floorY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Forward-pitched head + glowing visor slit
    const headX = cx + figH * 0.11;
    const headY = topY + figH * 0.12;
    ctx.beginPath();
    ctx.arc(headX, headY, figH * 0.115, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = HIT_CYAN;
    ctx.fillRect(headX + 2, headY - 3, figH * 0.09, 4);
  }

  ctx.restore();
}

function drawHoloDecoy(
  ctx: CanvasRenderingContext2D,
  width: number,
  floorY: number,
  ceilingY: number,
  decoyX: number,
): void {
  const arenaH = floorY - ceilingY;
  const figH = Math.min(arenaH * 0.5, width * 0.135);
  const cx = decoyX * width;
  const topY = floorY - figH;

  ctx.save();
  // Dual-ghost offset silhouettes
  const offsets = [-9, 9];
  for (let i = 0; i < offsets.length; i++) {
    const gx = cx + offsets[i];
    ctx.strokeStyle = i === 0 ? 'rgba(0, 240, 255, 0.72)' : 'rgba(168, 85, 247, 0.72)';
    ctx.fillStyle = i === 0 ? 'rgba(0, 240, 255, 0.12)' : 'rgba(168, 85, 247, 0.12)';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);

    ctx.beginPath();
    ctx.moveTo(gx - figH * 0.22, floorY);
    ctx.lineTo(gx - figH * 0.12, topY + figH * 0.26);
    ctx.lineTo(gx + figH * 0.18, topY + figH * 0.24);
    ctx.lineTo(gx + figH * 0.24, floorY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(gx + figH * 0.06, topY + figH * 0.13, figH * 0.105, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Holo tag above decoy
  ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#E879F9';
  ctx.fillText('HOLO', cx, topY - 10);
  ctx.restore();
}

function drawScopeVignette(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  anchorAmmo: number,
): void {
  ctx.save();
  const radius = Math.max(width, height) * 0.72;
  const grad = ctx.createRadialGradient(
    width * 0.5,
    height * 0.48,
    radius * 0.42,
    width * 0.5,
    height * 0.48,
    radius,
  );
  grad.addColorStop(0, 'rgba(7, 11, 20, 0)');
  grad.addColorStop(1, anchorAmmo > 0 ? 'rgba(2, 6, 16, 0.65)' : 'rgba(55, 8, 22, 0.55)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Corner scope brackets
  const pad = 18;
  const len = 24;
  ctx.strokeStyle = anchorAmmo > 0 ? 'rgba(0, 174, 239, 0.42)' : 'rgba(255, 51, 102, 0.55)';
  ctx.lineWidth = 2;
  const corners: Array<[number, number, number, number]> = [
    [pad, pad, 1, 1],
    [width - pad, pad, -1, 1],
    [pad, height - pad, 1, -1],
    [width - pad, height - pad, -1, -1],
  ];
  for (const [cx, cy, dx, dy] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx + dx * len, cy);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx, cy + dy * len);
    ctx.stroke();
  }
  ctx.restore();
}

function drawShotEffects(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  floorY: number,
  ceilingY: number,
  effects: EffectsState,
): void {
  if (effects.flashAlpha > 0.005) {
    ctx.save();
    ctx.fillStyle = effects.beamHit
      ? `rgba(0, 240, 255, ${effects.flashAlpha.toFixed(3)})`
      : `rgba(255, 51, 102, ${effects.flashAlpha.toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  if (effects.beamAlpha > 0.005) {
    const bx = effects.beamX * width;
    const alpha = clamp01(effects.beamAlpha);
    const beamColor = effects.beamHit ? HIT_CYAN : OVERHEAT_CRIMSON;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.shadowColor = beamColor;
    ctx.shadowBlur = 28;

    // Outer beam column
    ctx.fillStyle = effects.beamHit ? 'rgba(0, 240, 255, 0.35)' : 'rgba(255, 51, 102, 0.35)';
    ctx.fillRect(bx - 12, ceilingY - 12, 24, floorY - ceilingY + 24);

    // Core beam
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(bx - 2.5, ceilingY - 12, 5, floorY - ceilingY + 24);

    // Impact ring at torso height
    const torsoY = floorY - (floorY - ceilingY) * 0.34;
    const ringR = 14 + (1 - alpha) * 48;
    ctx.strokeStyle = beamColor;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(bx, torsoY, ringR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  if (effects.sparks.length > 0) {
    ctx.save();
    for (let i = 0; i < effects.sparks.length; i++) {
      const s = effects.sparks[i];
      const lifeRatio = clamp01(s.lifeMs / s.maxLifeMs);
      const sx = s.x * width;
      const sy = s.y * height;
      const size = 2.5 + lifeRatio * 4;

      ctx.globalAlpha = lifeRatio;
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.moveTo(sx, sy - size);
      ctx.lineTo(sx + size, sy);
      ctx.lineTo(sx, sy + size);
      ctx.lineTo(sx - size, sy);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
}

function drawHud(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  match: MatchState,
  timeRemainingMs: number,
  anchorAmmo: number,
  decoyCharges: number,
  jiggleCooldownMs: number,
): void {
  ctx.save();
  const compact = width < 820;
  const topY = compact ? 18 : 22;

  // Center countdown timer
  const secStr = (Math.max(0, timeRemainingMs) / 1000).toFixed(2).padStart(5, '0');
  const timerColor =
    timeRemainingMs <= 1500
      ? OVERHEAT_CRIMSON
      : timeRemainingMs <= 3000
        ? BAIT_AMBER
        : '#FFFFFF';

  const timerFontSize = compact ? 34 : 44;
  ctx.font = `900 ${timerFontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = timerColor;
  ctx.shadowColor = timerColor;
  ctx.shadowBlur = timeRemainingMs <= 3000 ? 14 : 6;
  ctx.fillText(secStr, width * 0.5, topY - 2);
  ctx.shadowBlur = 0;

  // Round subtitle under timer
  ctx.font = `700 ${compact ? 11 : 12}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.fillStyle = match.isMatchPoint ? BAIT_AMBER : 'rgba(148, 163, 184, 0.85)';
  const scoreTag = `P1 ${match.stats.P1.roundsWon} - ${match.stats.P2.roundsWon} P2`;
  const roundLabel = match.isMatchPoint
    ? `ROUND ${match.roundNumber} · ${scoreTag} · MATCH POINT`
    : `ROUND ${match.roundNumber} · ${scoreTag} · FIRST TO ${match.winTarget}`;
  ctx.fillText(roundLabel, width * 0.5, topY + timerFontSize + 2);

  // Player cards (Left = P1, Right = P2)
  const cardW = compact ? 180 : 250;
  const cardH = compact ? 64 : 72;
  const sidePad = compact ? 22 : 34;

  const p1Label =
    match.config.mode === '1P_PRO_AI'
      ? 'YOU'
      : match.config.mode === 'ATTRACT_BOT'
        ? 'BOT 1'
        : 'P1';
  const p2Label =
    match.config.mode === '1P_PRO_AI'
      ? 'PRO AI'
      : match.config.mode === 'ATTRACT_BOT'
        ? 'BOT 2'
        : 'P2';

  const players: Array<{
    id: 'P1' | 'P2';
    label: string;
    role: 'ANCHOR' | 'RUNNER';
    x: number;
    alignRight: boolean;
  }> = [
    { id: 'P1', label: p1Label, role: match.p1Role, x: sidePad, alignRight: false },
    { id: 'P2', label: p2Label, role: match.p2Role, x: width - sidePad - cardW, alignRight: true },
  ];

  for (const p of players) {
    const isAnchor = p.role === 'ANCHOR';
    const accent = isAnchor ? C9_BLUE : HIT_CYAN;
    drawRoundedRect(ctx, p.x, topY, cardW, cardH, 10);
    ctx.fillStyle = 'rgba(10, 17, 32, 0.86)';
    ctx.fill();
    ctx.strokeStyle = isAnchor ? 'rgba(0, 174, 239, 0.5)' : 'rgba(0, 240, 255, 0.5)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const textX = p.alignRight ? p.x + cardW - 14 : p.x + 14;
    ctx.textAlign = p.alignRight ? 'right' : 'left';
    ctx.font = `800 ${compact ? 14 : 16}px ui-sans-serif, system-ui, sans-serif`;
    ctx.fillStyle = accent;
    ctx.fillText(`${p.label}: ${p.role}`, textX, topY + 10);

    // Win pips
    const wins = match.stats[p.id].roundsWon;
    const pipR = 5;
    const pipGap = 15;
    for (let i = 0; i < match.winTarget; i++) {
      const pipX = p.alignRight
        ? textX - pipR - i * pipGap
        : textX + pipR + i * pipGap;
      const pipY = topY + 37;
      ctx.beginPath();
      ctx.arc(pipX, pipY, pipR, 0, Math.PI * 2);
      if (i < wins) {
        ctx.fillStyle = accent;
        ctx.fill();
      } else {
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }

    // Resource status line
    ctx.font = `700 ${compact ? 11 : 12}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    if (isAnchor) {
      const loaded = anchorAmmo > 0;
      ctx.fillStyle = loaded ? '#7CE0FF' : OVERHEAT_CRIMSON;
      ctx.fillText(loaded ? '1/1 LOADED' : '0/1 OVERHEAT', textX, topY + 49);
    } else {
      const decoyReady = decoyCharges > 0;
      const jiggleCd =
        jiggleCooldownMs > 0
          ? `JIGGLE ${(jiggleCooldownMs / 1000).toFixed(1)}s`
          : 'JIGGLE READY';
      ctx.fillStyle = decoyReady ? '#E879F9' : '#94A3B8';
      ctx.fillText(
        `${decoyReady ? 'HOLO 1/1' : 'HOLO 0/1'} · ${jiggleCd}`,
        textX,
        topY + 49,
      );
    }
  }

  // Bottom keycap badges
  const badgeY = height - (compact ? 38 : 42);
  ctx.font = `700 ${compact ? 11 : 12}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const runnerHint = '[A] JIGGLE   [S] HOLO   [D] SWING';
  const anchorHint = '[SPACE] FIRE';
  const fullHint = `${runnerHint}    |    ${anchorHint}`;
  const pillW = Math.min(width - 40, compact ? 440 : 540);
  const pillH = 28;
  drawRoundedRect(ctx, width * 0.5 - pillW * 0.5, badgeY - pillH * 0.5, pillW, pillH, 8);
  ctx.fillStyle = 'rgba(10, 17, 32, 0.88)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(0, 174, 239, 0.35)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = '#CBD5E1';
  ctx.fillText(fullHint, width * 0.5, badgeY);

  // Jiggle cooldown mini progress bar if cooling down
  if (jiggleCooldownMs > 0) {
    const ratio = clamp01(jiggleCooldownMs / JIGGLE_COOLDOWN_MS);
    const barW = 110;
    const barX = width * 0.5 - barW * 0.5;
    const barY = badgeY - 24;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fillRect(barX, barY, barW, 4);
    ctx.fillStyle = BAIT_AMBER;
    ctx.fillRect(barX, barY, barW * (1 - ratio), 4);
  }

  ctx.restore();
}

function isShotOutcomeValue(outcome: string | null): outcome is ShotOutcome {
  return (
    outcome === 'HIT' ||
    outcome === 'BAITED_JIGGLE' ||
    outcome === 'BAITED_DECOY' ||
    outcome === 'WHIFF_EMPTY'
  );
}

function drawKillcamOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  floorY: number,
  ceilingY: number,
  match: MatchState,
  frame: ReplayFrame,
  progress: number,
): void {
  ctx.save();

  // Sleek cinematic horizontal scanlines
  ctx.fillStyle = 'rgba(0, 174, 239, 0.05)';
  for (let y = 0; y < height; y += 5) {
    ctx.fillRect(0, y, width, 1.5);
  }

  // Dark vignette border around viewport
  ctx.strokeStyle = 'rgba(255, 51, 102, 0.32)';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, width - 8, height - 8);

  const compact = width < 820;
  const badgeW = compact ? 228 : 264;
  const badgeH = 34;
  const bx = compact ? 22 : 34;
  const by = compact ? 92 : 104;

  // Glowing SLOW-MO REPLAY corner badge + 0.15x speed tag
  drawRoundedRect(ctx, bx, by, badgeW, badgeH, 7);
  ctx.fillStyle = 'rgba(10, 17, 32, 0.92)';
  ctx.fill();
  ctx.strokeStyle = OVERHEAT_CRIMSON;
  ctx.lineWidth = 1.75;
  ctx.stroke();

  // Live replay dot
  ctx.fillStyle = OVERHEAT_CRIMSON;
  ctx.beginPath();
  ctx.arc(bx + 16, by + badgeH * 0.5, 4.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = '800 12px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText('SLOW-MO REPLAY', bx + 28, by + badgeH * 0.5);

  // Speed tag pill (0.15x)
  const speedW = 48;
  const speedX = bx + badgeW - speedW - 6;
  drawRoundedRect(ctx, speedX, by + 6, speedW, badgeH - 12, 4);
  ctx.fillStyle = 'rgba(255, 51, 102, 0.22)';
  ctx.fill();
  ctx.font = '800 11px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#FDA4AF';
  ctx.fillText('0.15x', speedX + speedW * 0.5, by + badgeH * 0.5);

  const showShotBanner = frame.shotFired || progress >= 0.55;
  const activeOutcome: ShotOutcome | null =
    frame.shotOutcome ?? (isShotOutcomeValue(match.round.outcome) ? match.round.outcome : null);

  if (showShotBanner && activeOutcome) {
    const sightX = SIGHTLINE_X * width;
    const isHit = activeOutcome === 'HIT';
    const beamColor = isHit ? HIT_CYAN : OVERHEAT_CRIMSON;

    // Frozen Rail-Beam line at SIGHTLINE_X
    ctx.save();
    ctx.shadowColor = beamColor;
    ctx.shadowBlur = 24;
    ctx.fillStyle = isHit ? 'rgba(0, 240, 255, 0.34)' : 'rgba(255, 51, 102, 0.34)';
    ctx.fillRect(sightX - 10, ceilingY - 8, 20, floorY - ceilingY + 16);

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(sightX - 2.5, ceilingY - 8, 5, floorY - ceilingY + 16);
    ctx.restore();

    const reactionMs = frame.reactionMs ?? match.round.reactionMs ?? 0;
    const missDistancePx =
      frame.missDistancePx > 0 ? frame.missDistancePx : match.round.missDistancePx;

    let callout = 'FLINCHED!';
    let calloutColor = OVERHEAT_CRIMSON;
    if (activeOutcome === 'HIT') {
      callout = `ICE COLD \u2014 ${reactionMs}ms`;
      calloutColor = HIT_CYAN;
    } else if (activeOutcome === 'BAITED_JIGGLE') {
      callout = `BAITED! MISSED BY ${missDistancePx}px`;
      calloutColor = BAIT_AMBER;
    } else if (activeOutcome === 'BAITED_DECOY') {
      callout = 'HOLO BAITED!';
      calloutColor = BAIT_AMBER;
    }

    // Bold 3-meter-readable callout banner
    const bannerFontSize = compact ? 22 : 34;
    ctx.font = `900 ${bannerFontSize}px ui-sans-serif, system-ui, sans-serif`;
    const textMetrics = ctx.measureText(callout);
    const bannerW = Math.min(width - 48, Math.max(300, textMetrics.width + 64));
    const bannerH = compact ? 52 : 66;
    const bannerX = width * 0.5 - bannerW * 0.5;
    const bannerY = height * 0.23;

    drawRoundedRect(ctx, bannerX, bannerY, bannerW, bannerH, 12);
    ctx.fillStyle = 'rgba(7, 11, 20, 0.9)';
    ctx.fill();
    ctx.strokeStyle = calloutColor;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = calloutColor;
    ctx.shadowColor = calloutColor;
    ctx.shadowBlur = 14;
    ctx.fillText(callout, width * 0.5, bannerY + bannerH * 0.5);
  }

  ctx.restore();
}

export function renderArena(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  dpr: number,
  match: MatchState,
  effects: EffectsState,
  killcamFrame: ReplayFrame | null,
  killcamProgress: number,
): void {
  if (width <= 0 || height <= 0) {
    return;
  }

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // Base dark navy fill (stays edge-to-edge even under camera shake)
  ctx.fillStyle = BG_NAVY;
  ctx.fillRect(0, 0, width, height);

  // Apply decaying camera shake
  ctx.translate(effects.shakeOffsetX, effects.shakeOffsetY);

  const ceilingY = Math.max(96, height * 0.19);
  const floorY = height * 0.74;

  const activeRound = match.round;
  const runnerX = killcamFrame ? killcamFrame.runnerX : activeRound.runnerX;
  const runnerAction = killcamFrame ? killcamFrame.runnerAction : activeRound.runnerAction;
  const decoyActive = killcamFrame ? killcamFrame.decoyActive : activeRound.decoyActive;
  const decoyX = killcamFrame ? killcamFrame.decoyX : activeRound.decoyX;
  const timeRemainingMs = killcamFrame ? killcamFrame.timeRemainingMs : activeRound.timeRemainingMs;
  const scrambleAlpha = killcamFrame
    ? killcamFrame.scrambleAlpha
    : clamp01(activeRound.scrambleRemainingMs / SCRAMBLE_DURATION_MS);
  const anchorAmmo = killcamFrame
    ? killcamFrame.shotFired
      ? 0
      : 1
    : activeRound.anchorAmmo;

  drawTacticalGrid(ctx, width, height, floorY, ceilingY);
  drawArenaZones(ctx, width, floorY, ceilingY);
  drawSightline(ctx, width, floorY, ceilingY, timeRemainingMs, anchorAmmo, scrambleAlpha);

  if (decoyActive) {
    drawHoloDecoy(ctx, width, floorY, ceilingY, decoyX);
  }

  drawRunnerSilhouette(ctx, width, floorY, ceilingY, runnerX, runnerAction);
  if (!killcamFrame || killcamFrame.shotFired || killcamProgress >= 0.55) {
    drawShotEffects(ctx, width, height, floorY, ceilingY, effects);
  }
  drawScopeVignette(ctx, width, height, anchorAmmo);

  drawHud(
    ctx,
    width,
    height,
    match,
    timeRemainingMs,
    anchorAmmo,
    activeRound.decoyCharges,
    activeRound.jiggleCooldownMs,
  );

  if (killcamFrame) {
    drawKillcamOverlay(
      ctx,
      width,
      height,
      floorY,
      ceilingY,
      match,
      killcamFrame,
      killcamProgress,
    );
  }

  ctx.restore();
}
