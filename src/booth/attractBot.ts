import { IDLE_ATTRACT_TIMEOUT_MS } from '../engine/constants';
import { createProAiController, type ProAiController } from '../engine/proAi';
import type {
  InputFrame,
  MatchPhase,
  MatchState,
  ProTimingProfile,
} from '../engine/types';

export interface AttractDuoControllers {
  p1Ai: ProAiController;
  p2Ai: ProAiController;
}

export function createAttractDuo(
  profile: ProTimingProfile,
  seed: number,
): AttractDuoControllers {
  const cleanSeed = seed >>> 0;
  return {
    p1Ai: createProAiController(profile, cleanSeed),
    p2Ai: createProAiController(profile, ((cleanSeed ^ 0x517cc1b7) + 1) >>> 0),
  };
}

export function stepAttractInputs(
  duo: AttractDuoControllers,
  match: MatchState,
): InputFrame {
  const anchorAi = match.p1Role === 'ANCHOR' ? duo.p1Ai : duo.p2Ai;
  const runnerAi = match.p1Role === 'RUNNER' ? duo.p1Ai : duo.p2Ai;

  const fire = anchorAi.decideAnchor(match.round);
  const runnerMove = runnerAi.decideRunner(match.round, match.roundNumber);

  return {
    jiggle: runnerMove.jiggle,
    decoy: runnerMove.decoy,
    swing: runnerMove.swing,
    fire,
  };
}

export function shouldTriggerAttract(
  phase: MatchPhase,
  idleElapsedMs: number,
  modalOpen: boolean,
): boolean {
  if (modalOpen) {
    return false;
  }
  if (phase !== 'TITLE' && phase !== 'MATCH_OVER') {
    return false;
  }
  return idleElapsedMs >= IDLE_ATTRACT_TIMEOUT_MS;
}
