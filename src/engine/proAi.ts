import rawProCurves from '../data/pro_timing_curves.json';
import { JIGGLE_TOTAL_MS } from './constants';
import { createPrng, randomRange } from './prng';
import type { ProTimingProfile, RoundState } from './types';

export const DEFAULT_PRO_PROFILE: ProTimingProfile = {
  tag: rawProCurves.tag,
  isLiveCapture: rawProCurves.isLiveCapture,
  anchorReactionMs: {
    p10: rawProCurves.anchorReactionMs.p10,
    p25: rawProCurves.anchorReactionMs.p25,
    p50: rawProCurves.anchorReactionMs.p50,
    p75: rawProCurves.anchorReactionMs.p75,
    p90: rawProCurves.anchorReactionMs.p90,
  },
  anchorBaitResistance: rawProCurves.anchorBaitResistance,
  runnerPacing: {
    jiggleWeight: rawProCurves.runnerPacing.jiggleWeight,
    decoyWeight: rawProCurves.runnerPacing.decoyWeight,
    swingWeight: rawProCurves.runnerPacing.swingWeight,
    lateClockSwingBoost: rawProCurves.runnerPacing.lateClockSwingBoost,
  },
};

export interface ProAiController {
  decideAnchor(round: RoundState): boolean;
  decideRunner(
    round: RoundState,
    roundNumber: number,
  ): { jiggle: boolean; decoy: boolean; swing: boolean };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function sampleReactionDelayMs(
  profile: ProTimingProfile,
  rng: () => number,
): number {
  const { p10, p25, p50, p75, p90 } = profile.anchorReactionMs;
  const q10 = p10;
  const q25 = Math.max(q10, p25);
  const q50 = Math.max(q25, p50);
  const q75 = Math.max(q50, p75);
  const q90 = Math.max(q75, p90);

  const u = clamp(rng(), 0, 1);

  let sampled: number;
  if (u <= 0.1) {
    sampled = q10;
  } else if (u <= 0.25) {
    sampled = q10 + ((u - 0.1) / 0.15) * (q25 - q10);
  } else if (u <= 0.5) {
    sampled = q25 + ((u - 0.25) / 0.25) * (q50 - q25);
  } else if (u <= 0.75) {
    sampled = q50 + ((u - 0.5) / 0.25) * (q75 - q50);
  } else if (u <= 0.9) {
    sampled = q75 + ((u - 0.75) / 0.15) * (q90 - q75);
  } else {
    sampled = q90;
  }

  return Math.round(sampled);
}

export function createProAiController(
  profile: ProTimingProfile,
  seed: number,
): ProAiController {
  const anchorRng = createPrng(seed);
  const runnerRng = createPrng((seed ^ 0x9e3779b9) >>> 0);

  // Per-round Anchor state
  let anchorInitialized = false;
  let lastAnchorTick = -1;
  let targetReactionMs = profile.anchorReactionMs.p50;
  let jiggleCount = 0;
  let wasJiggling = false;
  let willBiteJiggle = false;
  let jiggleBiteFireMs = 0;
  let evaluatedDecoy = false;
  let willBiteDecoy = false;
  let decoyBiteFireMs = 0;

  // Per-round Runner state
  let runnerInitialized = false;
  let lastRunnerTick = -1;
  let nextActionAtTimeRemainingMs = 0;

  function resetAnchorRound(): void {
    anchorInitialized = true;
    targetReactionMs = sampleReactionDelayMs(profile, anchorRng);
    jiggleCount = 0;
    wasJiggling = false;
    willBiteJiggle = false;
    jiggleBiteFireMs = 0;
    evaluatedDecoy = false;
    willBiteDecoy = false;
    decoyBiteFireMs = 0;
  }

  function resetRunnerRound(round: RoundState, roundNumber: number): void {
    runnerInitialized = true;
    const roundPaceShift = Math.min(4, Math.max(0, roundNumber - 1)) * 45;
    const initialWaitMs = Math.max(
      220,
      randomRange(runnerRng, 350, 950) - roundPaceShift,
    );
    nextActionAtTimeRemainingMs = Math.max(900, round.durationMs - initialWaitMs);
  }

  function decideAnchor(round: RoundState): boolean {
    if (!anchorInitialized || round.tick === 0 || round.tick < lastAnchorTick) {
      resetAnchorRound();
    }
    lastAnchorTick = round.tick;

    if (round.finished || round.anchorAmmo <= 0) {
      return false;
    }

    if (round.runnerAction === 'FULL_SWING') {
      return round.actionElapsedMs >= targetReactionMs;
    }

    const baseResistance = clamp(profile.anchorBaitResistance, 0.05, 0.98);
    const lateClockPenalty = round.timeRemainingMs < 3000 ? 0.1 : 0;

    if (round.runnerAction === 'JIGGLE_BAIT') {
      if (!wasJiggling) {
        wasJiggling = true;
        jiggleCount += 1;
        const multiJigglePenalty = Math.max(0, jiggleCount - 1) * 0.08;
        const effectiveResistance = Math.max(
          0.15,
          baseResistance - multiJigglePenalty - lateClockPenalty,
        );
        willBiteJiggle = anchorRng() > effectiveResistance;
        jiggleBiteFireMs = randomRange(anchorRng, 95, 140);
      }
      if (willBiteJiggle && round.actionElapsedMs >= jiggleBiteFireMs) {
        return true;
      }
    } else {
      wasJiggling = false;
      willBiteJiggle = false;
    }

    if (round.decoyActive) {
      if (!evaluatedDecoy) {
        evaluatedDecoy = true;
        const effectiveResistance = Math.max(
          0.15,
          baseResistance - lateClockPenalty,
        );
        willBiteDecoy = anchorRng() > effectiveResistance;
        decoyBiteFireMs = randomRange(anchorRng, 95, 140);
      }
      if (willBiteDecoy && round.decoyElapsedMs >= decoyBiteFireMs) {
        return true;
      }
    } else {
      evaluatedDecoy = false;
      willBiteDecoy = false;
    }

    return false;
  }

  function decideRunner(
    round: RoundState,
    roundNumber: number,
  ): { jiggle: boolean; decoy: boolean; swing: boolean } {
    if (!runnerInitialized || round.tick === 0 || round.tick < lastRunnerTick) {
      resetRunnerRound(round, roundNumber);
    }
    lastRunnerTick = round.tick;

    if (round.finished || round.runnerAction !== 'IDLE') {
      return { jiggle: false, decoy: false, swing: false };
    }

    const canJiggle = round.jiggleCooldownMs === 0;
    const canDecoy = round.decoyCharges > 0 && !round.decoyActive;
    const canSwing = true;

    // Guarantee a Full Swing commit before the round clock expires
    if (round.timeRemainingMs <= 900 && canSwing) {
      return { jiggle: false, decoy: false, swing: true };
    }

    if (round.timeRemainingMs > nextActionAtTimeRemainingMs) {
      return { jiggle: false, decoy: false, swing: false };
    }

    const jiggleW = canJiggle ? Math.max(0, profile.runnerPacing.jiggleWeight) : 0;
    const decoyW = canDecoy ? Math.max(0, profile.runnerPacing.decoyWeight) : 0;
    const lateBoost =
      round.timeRemainingMs <= 3000
        ? Math.max(0, profile.runnerPacing.lateClockSwingBoost)
        : 0;
    const roundAdapt = Math.min(0.12, Math.max(0, roundNumber - 1) * 0.02);
    const swingW = Math.max(
      0.05,
      profile.runnerPacing.swingWeight + lateBoost + roundAdapt,
    );

    const totalW = jiggleW + decoyW + swingW;
    const roll = runnerRng() * totalW;

    if (roll < jiggleW && canJiggle) {
      nextActionAtTimeRemainingMs =
        round.timeRemainingMs - (JIGGLE_TOTAL_MS + randomRange(runnerRng, 220, 620));
      return { jiggle: true, decoy: false, swing: false };
    }

    if (roll < jiggleW + decoyW && canDecoy) {
      nextActionAtTimeRemainingMs =
        round.timeRemainingMs - randomRange(runnerRng, 120, 260);
      return { jiggle: false, decoy: true, swing: false };
    }

    return { jiggle: false, decoy: false, swing: true };
  }

  return {
    decideAnchor,
    decideRunner,
  };
}
