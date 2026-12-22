import {
  ARENA_REF_WIDTH_PX,
  BLITZ_ROUND_DURATION_MS,
  BLITZ_WIN_TARGET,
  BO5_WIN_TARGET,
  DECOY_DURATION_MS,
  FIXED_DT_MS,
  GAP_END_X,
  GAP_START_X,
  JIGGLE_COOLDOWN_MS,
  JIGGLE_PEAK_MS,
  JIGGLE_PEAK_X,
  JIGGLE_SHOULDER_HALF_WIDTH,
  JIGGLE_TOTAL_MS,
  MATCH_POINT_DURATION_MS,
  ROLE_SWAP_BANNER_MS,
  ROUND_DURATION_MS,
  RUNNER_CORE_HALF_WIDTH,
  SCRAMBLE_DURATION_MS,
  SIGHTLINE_X,
  SWING_DURATION_MS,
} from './constants';
import type {
  InputFrame,
  MatchConfig,
  MatchState,
  PlayerId,
  PlayerMatchStats,
  Role,
  RoundOutcome,
  RoundState,
  RunnerAction,
} from './types';

export const EMPTY_INPUT: InputFrame = {
  jiggle: false,
  decoy: false,
  swing: false,
  fire: false,
};

function createEmptyPlayerStats(): PlayerMatchStats {
  return {
    roundsWon: 0,
    cleanHits: 0,
    baitsLanded: 0,
    currentBaitStreak: 0,
    maxBaitStreak: 0,
    fastestReactionMs: null,
  };
}

export function createRoundState(durationMs: number = ROUND_DURATION_MS): RoundState {
  return {
    tick: 0,
    durationMs,
    timeRemainingMs: durationMs,
    runnerX: GAP_START_X,
    runnerAction: 'IDLE',
    actionElapsedMs: 0,
    jiggleCooldownMs: 0,
    decoyCharges: 1,
    decoyActive: false,
    decoyElapsedMs: 0,
    decoyX: GAP_START_X,
    scrambleRemainingMs: 0,
    anchorAmmo: 1,
    finished: false,
    winnerRole: null,
    outcome: null,
    reactionMs: null,
    missDistancePx: 0,
  };
}

export function stepRound(
  state: RoundState,
  input: InputFrame,
  dtMs: number = FIXED_DT_MS,
): RoundState {
  // 1. If already finished, return state unchanged
  if (state.finished) {
    return state;
  }

  // 2. Decrement cooldown and scramble timers
  let jiggleCooldownMs = Math.max(0, state.jiggleCooldownMs - dtMs);
  let scrambleRemainingMs = Math.max(0, state.scrambleRemainingMs - dtMs);

  let runnerAction: RunnerAction = state.runnerAction;
  let actionElapsedMs = state.actionElapsedMs;
  let runnerX = state.runnerX;
  let decoyCharges = state.decoyCharges;
  let decoyActive = state.decoyActive;
  let decoyElapsedMs = state.decoyElapsedMs;
  let decoyX = state.decoyX;

  // 3. Process Runner inputs (FULL_SWING cannot be canceled once started)
  if (input.swing && runnerAction === 'IDLE') {
    runnerAction = 'FULL_SWING';
    actionElapsedMs = 0;
  } else if (input.jiggle && runnerAction === 'IDLE' && jiggleCooldownMs === 0) {
    runnerAction = 'JIGGLE_BAIT';
    actionElapsedMs = 0;
    jiggleCooldownMs = JIGGLE_COOLDOWN_MS;
  }

  if (
    input.decoy &&
    decoyCharges > 0 &&
    !decoyActive &&
    runnerAction !== 'FULL_SWING'
  ) {
    decoyCharges = 0;
    decoyActive = true;
    decoyElapsedMs = 0;
    decoyX = GAP_START_X;
    scrambleRemainingMs = SCRAMBLE_DURATION_MS;
  }

  // 4. Advance Runner & Decoy positions by dtMs
  if (runnerAction === 'JIGGLE_BAIT') {
    actionElapsedMs += dtMs;
    if (actionElapsedMs <= JIGGLE_PEAK_MS) {
      runnerX =
        GAP_START_X +
        (JIGGLE_PEAK_X - GAP_START_X) * (actionElapsedMs / JIGGLE_PEAK_MS);
    } else if (actionElapsedMs < JIGGLE_TOTAL_MS) {
      runnerX =
        JIGGLE_PEAK_X -
        (JIGGLE_PEAK_X - GAP_START_X) *
          ((actionElapsedMs - JIGGLE_PEAK_MS) / (JIGGLE_TOTAL_MS - JIGGLE_PEAK_MS));
    } else {
      runnerAction = 'IDLE';
      runnerX = GAP_START_X;
      actionElapsedMs = 0;
    }
  } else if (runnerAction === 'FULL_SWING') {
    actionElapsedMs += dtMs;
    runnerX =
      GAP_START_X +
      (GAP_END_X - GAP_START_X) * Math.min(1, actionElapsedMs / SWING_DURATION_MS);
  } else {
    runnerX = GAP_START_X;
    actionElapsedMs = 0;
  }

  if (decoyActive) {
    decoyElapsedMs += dtMs;
    decoyX =
      GAP_START_X +
      (GAP_END_X - GAP_START_X) * Math.min(1, decoyElapsedMs / DECOY_DURATION_MS);
    if (decoyElapsedMs >= DECOY_DURATION_MS) {
      decoyActive = false;
    }
  }

  // 5. Evaluate Anchor shot (strictly 1 bullet per round)
  let anchorAmmo = state.anchorAmmo;
  let finished = false;
  let winnerRole: Role | null = null;
  let outcome: RoundOutcome | null = null;
  let reactionMs: number | null = null;
  let missDistancePx = 0;
  let timeRemainingMs = state.timeRemainingMs;

  if (input.fire && anchorAmmo > 0) {
    anchorAmmo = 0;
    finished = true;

    if (
      runnerAction === 'FULL_SWING' &&
      Math.abs(runnerX - SIGHTLINE_X) <= RUNNER_CORE_HALF_WIDTH
    ) {
      outcome = 'HIT';
      winnerRole = 'ANCHOR';
      reactionMs = Math.round(actionElapsedMs);
      missDistancePx = 0;
    } else if (runnerAction === 'JIGGLE_BAIT') {
      outcome = 'BAITED_JIGGLE';
      winnerRole = 'RUNNER';
      missDistancePx = Math.max(
        1,
        Math.round(
          (SIGHTLINE_X - (runnerX + JIGGLE_SHOULDER_HALF_WIDTH)) * ARENA_REF_WIDTH_PX,
        ),
      );
    } else if (decoyActive) {
      outcome = 'BAITED_DECOY';
      winnerRole = 'RUNNER';
      missDistancePx = Math.max(
        1,
        Math.round(Math.abs(SIGHTLINE_X - decoyX) * ARENA_REF_WIDTH_PX),
      );
    } else {
      outcome = 'WHIFF_EMPTY';
      winnerRole = 'RUNNER';
      missDistancePx = Math.max(
        1,
        Math.round(Math.abs(SIGHTLINE_X - runnerX) * ARENA_REF_WIDTH_PX),
      );
    }
  }

  // 6. Check crossing or round clock timeout if not finished by shot
  if (!finished) {
    if (runnerAction === 'FULL_SWING' && runnerX >= GAP_END_X) {
      finished = true;
      winnerRole = 'RUNNER';
      outcome = 'CROSSED';
    } else {
      timeRemainingMs = Math.max(0, timeRemainingMs - dtMs);
      if (timeRemainingMs <= 0) {
        finished = true;
        winnerRole = 'ANCHOR';
        outcome = 'TIMEOUT';
      }
    }
  }

  // 7. Increment tick counter
  return {
    tick: state.tick + 1,
    durationMs: state.durationMs,
    timeRemainingMs,
    runnerX,
    runnerAction,
    actionElapsedMs,
    jiggleCooldownMs,
    decoyCharges,
    decoyActive,
    decoyElapsedMs,
    decoyX,
    scrambleRemainingMs,
    anchorAmmo,
    finished,
    winnerRole,
    outcome,
    reactionMs,
    missDistancePx,
  };
}

export function createMatchState(config: MatchConfig): MatchState {
  const winTarget = config.blitz ? BLITZ_WIN_TARGET : BO5_WIN_TARGET;
  const roundDurationMs = config.blitz ? BLITZ_ROUND_DURATION_MS : ROUND_DURATION_MS;

  return {
    config,
    roundNumber: 1,
    winTarget,
    p1Role: 'ANCHOR',
    p2Role: 'RUNNER',
    phase: 'ACTIVE',
    phaseTimerMs: 0,
    isMatchPoint: false,
    round: createRoundState(roundDurationMs),
    stats: {
      P1: createEmptyPlayerStats(),
      P2: createEmptyPlayerStats(),
    },
    winnerPlayer: null,
  };
}

export function advanceMatchRound(match: MatchState): MatchState {
  if (!match.round.finished || match.round.winnerRole === null || match.phase === 'MATCH_OVER') {
    return match;
  }

  const anchorPlayer: PlayerId = match.p1Role === 'ANCHOR' ? 'P1' : 'P2';
  const runnerPlayer: PlayerId = match.p1Role === 'RUNNER' ? 'P1' : 'P2';
  const roundWinnerPlayer: PlayerId =
    match.round.winnerRole === 'ANCHOR' ? anchorPlayer : runnerPlayer;

  const nextStats: Record<PlayerId, PlayerMatchStats> = {
    P1: { ...match.stats.P1 },
    P2: { ...match.stats.P2 },
  };

  nextStats[roundWinnerPlayer].roundsWon += 1;

  if (match.round.outcome === 'HIT') {
    nextStats[anchorPlayer].cleanHits += 1;
    if (match.round.reactionMs !== null) {
      const prevFastest = nextStats[anchorPlayer].fastestReactionMs;
      nextStats[anchorPlayer].fastestReactionMs =
        prevFastest === null
          ? match.round.reactionMs
          : Math.min(prevFastest, match.round.reactionMs);
    }
  }

  if (match.round.outcome === 'BAITED_JIGGLE' || match.round.outcome === 'BAITED_DECOY') {
    nextStats[runnerPlayer].baitsLanded += 1;
    nextStats[runnerPlayer].currentBaitStreak += 1;
    nextStats[runnerPlayer].maxBaitStreak = Math.max(
      nextStats[runnerPlayer].maxBaitStreak,
      nextStats[runnerPlayer].currentBaitStreak,
    );
  } else if (match.round.winnerRole === 'ANCHOR') {
    nextStats[runnerPlayer].currentBaitStreak = 0;
  }

  const matchWinner: PlayerId | null =
    nextStats.P1.roundsWon >= match.winTarget
      ? 'P1'
      : nextStats.P2.roundsWon >= match.winTarget
        ? 'P2'
        : null;

  if (matchWinner !== null) {
    return {
      ...match,
      phase: 'MATCH_OVER',
      phaseTimerMs: 0,
      stats: nextStats,
      winnerPlayer: matchWinner,
    };
  }

  const isSuddenDeath =
    nextStats.P1.roundsWon === match.winTarget - 1 &&
    nextStats.P2.roundsWon === match.winTarget - 1;

  const nextDurationMs = match.config.blitz
    ? BLITZ_ROUND_DURATION_MS
    : isSuddenDeath
      ? MATCH_POINT_DURATION_MS
      : ROUND_DURATION_MS;

  return {
    ...match,
    roundNumber: match.roundNumber + 1,
    p1Role: match.p2Role,
    p2Role: match.p1Role,
    phase: 'SWAP_BANNER',
    phaseTimerMs: ROLE_SWAP_BANNER_MS,
    isMatchPoint: isSuddenDeath,
    round: createRoundState(nextDurationMs),
    stats: nextStats,
    winnerPlayer: null,
  };
}
