import { DEFAULT_PRO_PROFILE } from '../engine/proAi';
import type { ProTimingProfile, Role, RoundState } from '../engine/types';

export interface ProCaptureSamples {
  reactionTimesMs: number[];
  anchorBaitedCount: number;
  anchorRounds: number;
  jiggleCount: number;
  decoyCount: number;
  swingCount: number;
  lateSwingCount: number;
}

export interface ProCaptureSession {
  tag: string;
  targetRounds: number;
  completedRounds: number;
  samples: ProCaptureSamples;
}

export type CaptureRunnerMove = 'jiggle' | 'decoy' | 'swing';

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function sanitizeCaptureTag(tag: string): string {
  const trimmed = tag.trim().slice(0, 24);
  return trimmed.length > 0 ? trimmed : 'C9 GUEST PRO';
}

function interpolateQuantile(sorted: number[], q: number): number {
  if (sorted.length === 0) {
    return DEFAULT_PRO_PROFILE.anchorReactionMs.p50;
  }
  if (sorted.length === 1) {
    return sorted[0];
  }
  const pos = clamp(q, 0, 1) * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const frac = pos - lo;
  return Math.round(sorted[lo] + (sorted[hi] - sorted[lo]) * frac);
}

export function createEmptyProCaptureSamples(): ProCaptureSamples {
  return {
    reactionTimesMs: [],
    anchorBaitedCount: 0,
    anchorRounds: 0,
    jiggleCount: 0,
    decoyCount: 0,
    swingCount: 0,
    lateSwingCount: 0,
  };
}

export function createProCaptureSession(
  tag: string,
  targetRounds = 3,
): ProCaptureSession {
  return {
    tag: sanitizeCaptureTag(tag),
    targetRounds: Math.max(1, Math.floor(targetRounds)),
    completedRounds: 0,
    samples: createEmptyProCaptureSamples(),
  };
}

export function recordRoundAction(
  session: ProCaptureSession,
  action: CaptureRunnerMove,
  timeRemainingMs: number,
): void {
  if (action === 'jiggle') {
    session.samples.jiggleCount += 1;
  } else if (action === 'decoy') {
    session.samples.decoyCount += 1;
  } else if (action === 'swing') {
    session.samples.swingCount += 1;
    if (timeRemainingMs <= 3000) {
      session.samples.lateSwingCount += 1;
    }
  }
}

export function recordRoundResult(
  session: ProCaptureSession,
  proRole: Role,
  round: RoundState,
): void {
  session.completedRounds += 1;

  if (proRole === 'ANCHOR') {
    session.samples.anchorRounds += 1;
    if (
      round.outcome === 'HIT' &&
      round.reactionMs !== null &&
      Number.isFinite(round.reactionMs) &&
      round.reactionMs > 0
    ) {
      session.samples.reactionTimesMs.push(Math.round(round.reactionMs));
    } else if (
      round.outcome === 'BAITED_JIGGLE' ||
      round.outcome === 'BAITED_DECOY'
    ) {
      session.samples.anchorBaitedCount += 1;
    }
  }
}

export function buildCapturedProProfile(
  tag: string,
  samples: ProCaptureSamples,
): ProTimingProfile {
  const cleanTag = sanitizeCaptureTag(tag);
  const validHits = samples.reactionTimesMs.filter(
    (ms) => Number.isFinite(ms) && ms > 0,
  );

  let anchorReactionMs: ProTimingProfile['anchorReactionMs'];

  if (validHits.length === 0) {
    anchorReactionMs = { ...DEFAULT_PRO_PROFILE.anchorReactionMs };
  } else if (validHits.length === 1) {
    const p50 = clamp(Math.round(validHits[0]), 120, 350);
    const raw = [p50 - 25, p50 - 12, p50, p50 + 18, p50 + 38].map((v) =>
      clamp(Math.round(v), 105, 420),
    );
    for (let i = 1; i < raw.length; i += 1) {
      raw[i] = Math.max(raw[i - 1], raw[i]);
    }
    anchorReactionMs = {
      p10: raw[0],
      p25: raw[1],
      p50: raw[2],
      p75: raw[3],
      p90: raw[4],
    };
  } else {
    const sorted = [...validHits].sort((a, b) => a - b);
    const raw = [0.1, 0.25, 0.5, 0.75, 0.9].map((q) =>
      clamp(interpolateQuantile(sorted, q), 105, 450),
    );
    for (let i = 1; i < raw.length; i += 1) {
      raw[i] = Math.max(raw[i - 1], raw[i]);
    }
    anchorReactionMs = {
      p10: raw[0],
      p25: raw[1],
      p50: raw[2],
      p75: raw[3],
      p90: raw[4],
    };
  }

  let anchorBaitResistance = DEFAULT_PRO_PROFILE.anchorBaitResistance;
  if (samples.anchorRounds > 0) {
    const observed =
      1 - clamp(samples.anchorBaitedCount / samples.anchorRounds, 0, 1);
    const weight = Math.min(1, samples.anchorRounds / 3);
    anchorBaitResistance = clamp(
      Number(
        (
          DEFAULT_PRO_PROFILE.anchorBaitResistance * (1 - weight) +
          observed * weight
        ).toFixed(3),
      ),
      0.45,
      0.95,
    );
  }

  const totalActions =
    samples.jiggleCount + samples.decoyCount + samples.swingCount;
  let runnerPacing = { ...DEFAULT_PRO_PROFILE.runnerPacing };
  if (totalActions > 0) {
    const def = DEFAULT_PRO_PROFILE.runnerPacing;
    const obsJ = samples.jiggleCount / totalActions;
    const obsD = samples.decoyCount / totalActions;
    const obsS = samples.swingCount / totalActions;
    const blend = Math.min(0.75, totalActions / 6);

    const jRaw = def.jiggleWeight * (1 - blend) + obsJ * blend;
    const dRaw = def.decoyWeight * (1 - blend) + obsD * blend;
    const sRaw = Math.max(0.05, def.swingWeight * (1 - blend) + obsS * blend);
    const sum = jRaw + dRaw + sRaw;

    const lateShare =
      samples.swingCount > 0 ? samples.lateSwingCount / samples.swingCount : 0.35;
    const lateBoost = clamp(
      Number((def.lateClockSwingBoost * (1 - blend) + lateShare * 0.55 * blend).toFixed(3)),
      0.15,
      0.55,
    );

    runnerPacing = {
      jiggleWeight: Number((jRaw / sum).toFixed(3)),
      decoyWeight: Number((dRaw / sum).toFixed(3)),
      swingWeight: Number((sRaw / sum).toFixed(3)),
      lateClockSwingBoost: lateBoost,
    };
  }

  return {
    tag: cleanTag,
    isLiveCapture: true,
    anchorReactionMs,
    anchorBaitResistance,
    runnerPacing,
  };
}
