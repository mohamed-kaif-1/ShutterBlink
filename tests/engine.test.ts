import { describe, expect, it } from 'vitest';
import { createSynthAudio } from '../src/audio/synthAudio';
import {
  createAttractDuo,
  shouldTriggerAttract,
  stepAttractInputs,
} from '../src/booth/attractBot';
import {
  buildCapturedProProfile,
  createEmptyProCaptureSamples,
  createProCaptureSession,
  recordRoundAction,
  recordRoundResult,
} from '../src/booth/proCapture';
import {
  ARENA_REF_WIDTH_PX,
  BLITZ_ROUND_DURATION_MS,
  BLITZ_WIN_TARGET,
  BO5_WIN_TARGET,
  DECOY_DURATION_MS,
  FIXED_DT_MS,
  GAP_END_X,
  GAP_START_X,
  IDLE_ATTRACT_TIMEOUT_MS,
  JIGGLE_COOLDOWN_MS,
  JIGGLE_PEAK_MS,
  JIGGLE_PEAK_X,
  JIGGLE_SHOULDER_HALF_WIDTH,
  JIGGLE_TOTAL_MS,
  KILLCAM_POST_FRAMES,
  KILLCAM_PRE_FRAMES,
  MATCH_POINT_DURATION_MS,
  REPLAY_BUFFER_CAPACITY,
  ROLE_SWAP_BANNER_MS,
  ROUND_DURATION_MS,
  RUNNER_CORE_HALF_WIDTH,
  SCRAMBLE_DURATION_MS,
  SIGHTLINE_X,
  SWING_DURATION_MS,
} from '../src/engine/constants';
import { createPrng, randomRange } from '../src/engine/prng';
import {
  createProAiController,
  DEFAULT_PRO_PROFILE,
  sampleReactionDelayMs,
} from '../src/engine/proAi';
import { createReplayBuffer } from '../src/engine/replayBuffer';
import {
  advanceMatchRound,
  createMatchState,
  createRoundState,
  EMPTY_INPUT,
  stepRound,
} from '../src/engine/simulation';
import {
  BOOTH_STATS_STORAGE_KEY,
  loadBoothStats,
  saveLiveProProfile,
  saveMatchResult,
  saveMutePreference,
  type StorageLike,
} from '../src/engine/storage';
import type { InputFrame, ProTimingProfile, ReplayFrame, RoundState } from '../src/engine/types';
import { generateQrMatrix } from '../src/render/qrCanvas';

function makeInput(overrides: Partial<InputFrame> = {}): InputFrame {
  return { ...EMPTY_INPUT, ...overrides };
}

function makeReplayFrame(
  tick: number,
  overrides: Partial<ReplayFrame> = {},
): ReplayFrame {
  return {
    tick,
    timeRemainingMs: Math.max(0, ROUND_DURATION_MS - tick * FIXED_DT_MS),
    runnerX: GAP_START_X,
    runnerAction: 'IDLE',
    actionElapsedMs: 0,
    decoyActive: false,
    decoyX: GAP_START_X,
    scrambleAlpha: 0,
    shotFired: false,
    shotOutcome: null,
    missDistancePx: 0,
    reactionMs: null,
    ...overrides,
  };
}

function advanceTicks(
  initialState: RoundState,
  ticks: number,
  input: InputFrame = EMPTY_INPUT,
  dtMs: number = FIXED_DT_MS,
): RoundState {
  let state = initialState;
  for (let i = 0; i < ticks; i += 1) {
    state = stepRound(state, input, dtMs);
  }
  return state;
}

describe('PRNG (Mulberry32)', () => {
  it('produces identical deterministic sequences for equal seeds', () => {
    for (const seed of [0, 42, 1337, 0xffffffff]) {
      const rngA = createPrng(seed);
      const rngB = createPrng(seed);
      const seqA = Array.from({ length: 20 }, () => rngA());
      const seqB = Array.from({ length: 20 }, () => rngB());
      expect(seqA).toEqual(seqB);
    }
  });

  it('produces distinct sequences for different seeds', () => {
    const rngA = createPrng(101);
    const rngB = createPrng(102);
    const seqA = Array.from({ length: 10 }, () => rngA());
    const seqB = Array.from({ length: 10 }, () => rngB());
    expect(seqA).not.toEqual(seqB);
  });

  it('bounds createPrng in [0, 1) and randomRange in [min, max)', () => {
    const rng = createPrng(987654);
    for (let i = 0; i < 1000; i += 1) {
      const value = rng();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }

    const min = 120;
    const max = 350;
    let sawLowerHalf = false;
    let sawUpperHalf = false;
    for (let i = 0; i < 200; i += 1) {
      const ranged = randomRange(rng, min, max);
      expect(ranged).toBeGreaterThanOrEqual(min);
      expect(ranged).toBeLessThan(max);
      if (ranged < (min + max) / 2) sawLowerHalf = true;
      if (ranged >= (min + max) / 2) sawUpperHalf = true;
    }
    expect(sawLowerHalf).toBe(true);
    expect(sawUpperHalf).toBe(true);
  });
});

describe('Initial round state', () => {
  it('initializes standard 8000ms clock, resources, position, and action', () => {
    const round = createRoundState();
    expect(round.tick).toBe(0);
    expect(round.durationMs).toBe(ROUND_DURATION_MS);
    expect(round.timeRemainingMs).toBe(8000);
    expect(round.anchorAmmo).toBe(1);
    expect(round.decoyCharges).toBe(1);
    expect(round.decoyActive).toBe(false);
    expect(round.runnerX).toBe(GAP_START_X);
    expect(round.runnerAction).toBe('IDLE');
    expect(round.jiggleCooldownMs).toBe(0);
    expect(round.finished).toBe(false);
    expect(round.winnerRole).toBeNull();
    expect(round.outcome).toBeNull();
    expect(round.reactionMs).toBeNull();
    expect(round.missDistancePx).toBe(0);
  });

  it('respects custom match-point and blitz round durations', () => {
    expect(createRoundState(MATCH_POINT_DURATION_MS).timeRemainingMs).toBe(6500);
    expect(createRoundState(BLITZ_ROUND_DURATION_MS).timeRemainingMs).toBe(6000);
  });
});

describe('JIGGLE_BAIT movement and cooldown', () => {
  it('follows piecewise linear trajectory (0..120ms peak 0.435, 120..260ms return 0.36) without crossing sightline', () => {
    let state = createRoundState();

    // Step 60ms: halfway to JIGGLE_PEAK_MS (120ms)
    state = stepRound(state, makeInput({ jiggle: true }), 60);
    expect(state.runnerAction).toBe('JIGGLE_BAIT');
    expect(state.actionElapsedMs).toBe(60);
    expect(state.runnerX).toBeCloseTo((GAP_START_X + JIGGLE_PEAK_X) / 2, 6);
    expect(state.runnerX).toBeLessThan(SIGHTLINE_X);

    // Step +60ms -> 120ms exact peak (0.435)
    state = stepRound(state, EMPTY_INPUT, 60);
    expect(state.actionElapsedMs).toBe(JIGGLE_PEAK_MS);
    expect(state.runnerX).toBeCloseTo(JIGGLE_PEAK_X, 6);
    expect(state.runnerX + JIGGLE_SHOULDER_HALF_WIDTH).toBeLessThan(SIGHTLINE_X);

    // Step +70ms -> 190ms (halfway back from 120ms to 260ms)
    state = stepRound(state, EMPTY_INPUT, 70);
    expect(state.actionElapsedMs).toBe(190);
    expect(state.runnerX).toBeCloseTo((JIGGLE_PEAK_X + GAP_START_X) / 2, 6);

    // Step +70ms -> 260ms completes jiggle and resets to IDLE at GAP_START_X
    state = stepRound(state, EMPTY_INPUT, 70);
    expect(state.runnerAction).toBe('IDLE');
    expect(state.runnerX).toBe(GAP_START_X);
    expect(state.actionElapsedMs).toBe(0);
  });

  it('never crosses SIGHTLINE_X across 60 Hz ticks during a jiggle', () => {
    let state = stepRound(createRoundState(), makeInput({ jiggle: true }), FIXED_DT_MS);
    for (let i = 0; i < 20; i += 1) {
      expect(state.runnerX).toBeLessThanOrEqual(JIGGLE_PEAK_X + 1e-9);
      expect(state.runnerX + JIGGLE_SHOULDER_HALF_WIDTH).toBeLessThan(SIGHTLINE_X);
      state = stepRound(state, EMPTY_INPUT, FIXED_DT_MS);
    }
    expect(state.runnerAction).toBe('IDLE');
  });

  it('enforces 700ms cooldown blocking immediate re-jiggle until cooldown reaches 0', () => {
    // Trigger jiggle with dt=260ms so runner returns to IDLE immediately with full 700ms cooldown
    let state = stepRound(createRoundState(), makeInput({ jiggle: true }), JIGGLE_TOTAL_MS);
    expect(state.runnerAction).toBe('IDLE');
    expect(state.jiggleCooldownMs).toBe(JIGGLE_COOLDOWN_MS);

    // Attempt re-jiggle after 400ms (remaining cooldown 300ms > 0) -> blocked
    state = stepRound(state, makeInput({ jiggle: true }), 400);
    expect(state.runnerAction).toBe('IDLE');
    expect(state.jiggleCooldownMs).toBe(300);

    // Step 299ms (remaining cooldown 1ms > 0) -> still blocked
    state = stepRound(state, makeInput({ jiggle: true }), 299);
    expect(state.runnerAction).toBe('IDLE');
    expect(state.jiggleCooldownMs).toBe(1);

    // Step 1ms -> cooldown hits 0 on step 2, allowing jiggle to trigger immediately
    state = stepRound(state, makeInput({ jiggle: true }), 1);
    expect(state.runnerAction).toBe('JIGGLE_BAIT');
    expect(state.jiggleCooldownMs).toBe(JIGGLE_COOLDOWN_MS);
  });
});

describe('FULL_SWING non-cancelable commit and CROSSED', () => {
  it('cannot be canceled or interrupted by jiggle or decoy once started', () => {
    let state = stepRound(createRoundState(), makeInput({ swing: true }), 80);
    expect(state.runnerAction).toBe('FULL_SWING');
    expect(state.runnerX).toBeCloseTo(
      GAP_START_X + (GAP_END_X - GAP_START_X) * (80 / SWING_DURATION_MS),
      6,
    );

    // Attempt to cancel with jiggle and decoy mid-swing
    state = stepRound(state, makeInput({ jiggle: true, decoy: true }), 80);
    expect(state.runnerAction).toBe('FULL_SWING');
    expect(state.actionElapsedMs).toBe(160);
    expect(state.runnerX).toBeCloseTo(SIGHTLINE_X, 6);
    expect(state.decoyCharges).toBe(1);
    expect(state.decoyActive).toBe(false);
    expect(state.jiggleCooldownMs).toBe(0);
  });

  it('wins as CROSSED for Runner upon reaching GAP_END_X alive', () => {
    let state = stepRound(createRoundState(), makeInput({ swing: true }), 160);
    expect(state.finished).toBe(false);

    state = stepRound(state, EMPTY_INPUT, 160);
    expect(state.runnerX).toBe(GAP_END_X);
    expect(state.finished).toBe(true);
    expect(state.winnerRole).toBe('RUNNER');
    expect(state.outcome).toBe('CROSSED');
    expect(state.missDistancePx).toBe(0);
  });
});

describe('HOLO_DECOY charges, traversal, scramble, and restrictions', () => {
  it('enforces 1 charge per round, traverses 0.36 -> 0.64 over 420ms, and runs 350ms scramble', () => {
    let state = stepRound(createRoundState(), makeInput({ decoy: true }), 210);
    expect(state.decoyCharges).toBe(0);
    expect(state.decoyActive).toBe(true);
    expect(state.decoyElapsedMs).toBe(210);
    expect(state.decoyX).toBeCloseTo(SIGHTLINE_X, 6);
    expect(state.scrambleRemainingMs).toBe(SCRAMBLE_DURATION_MS);

    // Step 140ms -> 350ms elapsed; scramble decays to 210ms on this tick (step 2 runs before step 3/4)
    state = stepRound(state, makeInput({ decoy: true }), 140);
    expect(state.decoyActive).toBe(true);
    expect(state.decoyElapsedMs).toBe(350);
    expect(state.scrambleRemainingMs).toBe(SCRAMBLE_DURATION_MS - 140);

    // Step +70ms -> 420ms total decoy transit completes and deactivates
    state = stepRound(state, EMPTY_INPUT, 70);
    expect(state.decoyElapsedMs).toBe(DECOY_DURATION_MS);
    expect(state.decoyX).toBe(GAP_END_X);
    expect(state.decoyActive).toBe(false);

    // Second decoy attempt in same round is ignored (0 charges)
    state = stepRound(state, makeInput({ decoy: true }), 140);
    expect(state.decoyActive).toBe(false);
    expect(state.decoyCharges).toBe(0);
    expect(state.scrambleRemainingMs).toBe(0);
  });

  it('blocks decoy deployment when triggered alongside or during FULL_SWING', () => {
    const simultaneous = stepRound(
      createRoundState(),
      makeInput({ swing: true, decoy: true }),
      50,
    );
    expect(simultaneous.runnerAction).toBe('FULL_SWING');
    expect(simultaneous.decoyActive).toBe(false);
    expect(simultaneous.decoyCharges).toBe(1);
    expect(simultaneous.scrambleRemainingMs).toBe(0);

    const midSwing = stepRound(simultaneous, makeInput({ decoy: true }), 50);
    expect(midSwing.decoyActive).toBe(false);
    expect(midSwing.decoyCharges).toBe(1);
  });
});

describe('Anchor shot evaluation and single-bullet limit', () => {
  it('records HIT, Anchor win, exact reactionMs, and missDistancePx === 0 when FULL_SWING intersects SIGHTLINE_X', () => {
    let state = stepRound(createRoundState(), makeInput({ swing: true }), 100);
    state = stepRound(state, makeInput({ fire: true }), 60);

    expect(state.finished).toBe(true);
    expect(state.anchorAmmo).toBe(0);
    expect(state.outcome).toBe('HIT');
    expect(state.winnerRole).toBe('ANCHOR');
    expect(state.reactionMs).toBe(160);
    expect(state.missDistancePx).toBe(0);
  });

  it('honors core hitbox edges around RUNNER_CORE_HALF_WIDTH during FULL_SWING', () => {
    // At t = 86ms: |runnerX - 0.50| = 0.06475 <= 0.065 -> HIT
    const hitEdge = stepRound(
      createRoundState(),
      makeInput({ swing: true, fire: true }),
      86,
    );
    expect(hitEdge.outcome).toBe('HIT');
    expect(hitEdge.reactionMs).toBe(86);

    // At t = 85ms: |runnerX - 0.50| = 0.065625 > 0.065 -> WHIFF_EMPTY
    const earlyMiss = stepRound(
      createRoundState(),
      makeInput({ swing: true, fire: true }),
      85,
    );
    expect(earlyMiss.outcome).toBe('WHIFF_EMPTY');
    expect(earlyMiss.winnerRole).toBe('RUNNER');
    expect(earlyMiss.missDistancePx).toBeGreaterThan(0);
  });

  it.each([
    { label: 'early FULL_SWING (t=70ms)', swingFirstMs: 70, fireStepMs: 10 },
    { label: 'late FULL_SWING (t=245ms)', swingFirstMs: 200, fireStepMs: 45 },
  ])('records WHIFF_EMPTY with positive missDistancePx for $label outside core hitbox', ({
    swingFirstMs,
    fireStepMs,
  }) => {
    let state = stepRound(createRoundState(), makeInput({ swing: true }), swingFirstMs);
    state = stepRound(state, makeInput({ fire: true }), fireStepMs);

    expect(state.finished).toBe(true);
    expect(state.anchorAmmo).toBe(0);
    expect(state.outcome).toBe('WHIFF_EMPTY');
    expect(state.winnerRole).toBe('RUNNER');
    expect(state.reactionMs).toBeNull();
    expect(Math.abs(state.runnerX - SIGHTLINE_X)).toBeGreaterThan(RUNNER_CORE_HALF_WIDTH);
    expect(state.missDistancePx).toBeGreaterThan(0);
  });

  it('records WHIFF_EMPTY when firing while Runner is IDLE', () => {
    const state = stepRound(createRoundState(), makeInput({ fire: true }), FIXED_DT_MS);
    expect(state.finished).toBe(true);
    expect(state.outcome).toBe('WHIFF_EMPTY');
    expect(state.winnerRole).toBe('RUNNER');
    expect(state.missDistancePx).toBe(
      Math.round(Math.abs(SIGHTLINE_X - GAP_START_X) * ARENA_REF_WIDTH_PX),
    );
  });

  it('records BAITED_JIGGLE with 5px missDistancePx when shot fires at jiggle peak', () => {
    const state = stepRound(
      createRoundState(),
      makeInput({ jiggle: true, fire: true }),
      JIGGLE_PEAK_MS,
    );

    expect(state.finished).toBe(true);
    expect(state.anchorAmmo).toBe(0);
    expect(state.outcome).toBe('BAITED_JIGGLE');
    expect(state.winnerRole).toBe('RUNNER');
    expect(state.reactionMs).toBeNull();
    expect(state.missDistancePx).toBe(5);
  });

  it('records BAITED_DECOY when shot fires during active HOLO_DECOY without jiggle', () => {
    let state = stepRound(createRoundState(), makeInput({ decoy: true }), 105);
    state = stepRound(state, makeInput({ fire: true }), 105);

    expect(state.finished).toBe(true);
    expect(state.decoyActive).toBe(true);
    expect(state.outcome).toBe('BAITED_DECOY');
    expect(state.winnerRole).toBe('RUNNER');
    expect(state.missDistancePx).toBeGreaterThanOrEqual(1);
  });
});

describe('Strict shot evaluation precedence (HIT > BAITED_JIGGLE > BAITED_DECOY > WHIFF_EMPTY)', () => {
  it('prioritizes HIT over BAITED_DECOY when decoy is active during a valid FULL_SWING core hit', () => {
    // Launch decoy first, then immediately start FULL_SWING while decoy is still traversing
    let state = stepRound(createRoundState(), makeInput({ decoy: true }), 50);
    expect(state.decoyActive).toBe(true);

    state = stepRound(state, makeInput({ swing: true }), 160);
    expect(state.decoyActive).toBe(true);
    expect(state.runnerAction).toBe('FULL_SWING');

    const hitState = stepRound(state, makeInput({ fire: true }), 1);
    expect(hitState.decoyActive).toBe(true);
    expect(hitState.outcome).toBe('HIT');
    expect(hitState.winnerRole).toBe('ANCHOR');
    expect(hitState.missDistancePx).toBe(0);
  });

  it('prioritizes BAITED_JIGGLE over BAITED_DECOY when JIGGLE_BAIT and HOLO_DECOY overlap', () => {
    const state = stepRound(
      createRoundState(),
      makeInput({ jiggle: true, decoy: true, fire: true }),
      JIGGLE_PEAK_MS,
    );

    expect(state.decoyActive).toBe(true);
    expect(state.runnerAction).toBe('JIGGLE_BAIT');
    expect(state.outcome).toBe('BAITED_JIGGLE');
    expect(state.winnerRole).toBe('RUNNER');
    expect(state.missDistancePx).toBe(5);
  });

  it('prioritizes BAITED_DECOY over WHIFF_EMPTY on an early FULL_SWING miss while decoy is active', () => {
    let state = stepRound(createRoundState(), makeInput({ decoy: true }), 50);
    state = stepRound(state, makeInput({ swing: true, fire: true }), 40);

    expect(state.decoyActive).toBe(true);
    expect(state.runnerAction).toBe('FULL_SWING');
    expect(state.outcome).toBe('BAITED_DECOY');
    expect(state.winnerRole).toBe('RUNNER');
  });
});

describe('Round clock timeout and post-finish immutability', () => {
  it('resolves TIMEOUT for Anchor when clock reaches 0ms over 60 Hz ticks', () => {
    const finalState = advanceTicks(createRoundState(ROUND_DURATION_MS), 480);

    expect(finalState.tick).toBe(480);
    expect(finalState.timeRemainingMs).toBe(0);
    expect(finalState.finished).toBe(true);
    expect(finalState.winnerRole).toBe('ANCHOR');
    expect(finalState.outcome).toBe('TIMEOUT');
    expect(finalState.anchorAmmo).toBe(1);
  });

  it('returns state unchanged on stepRound once finished === true (no double evaluation)', () => {
    const finishedByShot = stepRound(
      createRoundState(),
      makeInput({ jiggle: true, fire: true }),
      JIGGLE_PEAK_MS,
    );
    expect(finishedByShot.finished).toBe(true);

    const afterShotStep = stepRound(
      finishedByShot,
      makeInput({ swing: true, decoy: true, fire: true }),
      160,
    );
    expect(afterShotStep).toBe(finishedByShot);

    const finishedByTimeout = stepRound(createRoundState(100), EMPTY_INPUT, 100);
    expect(finishedByTimeout.outcome).toBe('TIMEOUT');
    const afterTimeoutStep = stepRound(
      finishedByTimeout,
      makeInput({ fire: true, swing: true }),
      50,
    );
    expect(afterTimeoutStep).toBe(finishedByTimeout);
  });
});

describe('Pure engine boundary (no DOM/browser references)', () => {
  it('contains zero window, document, HTMLCanvasElement, or CanvasRenderingContext2D references in src/engine/', async () => {
    const fsSpecifier = 'node:fs';
    const fs = (await import(/* @vite-ignore */ fsSpecifier)) as {
      readdirSync: (path: URL) => string[];
      readFileSync: (path: URL, encoding: 'utf8') => string;
    };

    const engineDirUrl = new URL('../src/engine/', import.meta.url);
    const engineFiles = fs
      .readdirSync(engineDirUrl)
      .filter((name) => name.endsWith('.ts'));

    expect(engineFiles.length).toBeGreaterThanOrEqual(4);

    const forbiddenIdentifiers = [
      /\bwindow\b/,
      /\bdocument\b/,
      /\bHTMLCanvasElement\b/,
      /\bCanvasRenderingContext2D\b/,
    ];

    for (const file of engineFiles) {
      const source = fs.readFileSync(new URL(file, engineDirUrl), 'utf8');
      for (const pattern of forbiddenIdentifiers) {
        expect(source, `${file} must not match ${pattern}`).not.toMatch(pattern);
      }
    }
  });
});

describe('ReplayBuffer (90-frame circular killcam buffer)', () => {
  it('fills up to REPLAY_BUFFER_CAPACITY (90) and caps getCount() at 90 when 130 frames are pushed', () => {
    const buffer = createReplayBuffer();
    expect(buffer.getCount()).toBe(0);

    for (let tick = 0; tick < REPLAY_BUFFER_CAPACITY; tick += 1) {
      buffer.pushFrame(makeReplayFrame(tick));
    }
    expect(buffer.getCount()).toBe(REPLAY_BUFFER_CAPACITY);

    for (let tick = REPLAY_BUFFER_CAPACITY; tick < 130; tick += 1) {
      buffer.pushFrame(makeReplayFrame(tick));
    }
    expect(buffer.getCount()).toBe(REPLAY_BUFFER_CAPACITY);
  });

  it('preserves frames 40..129 in strict chronological order after circular wrap-around', () => {
    const buffer = createReplayBuffer(REPLAY_BUFFER_CAPACITY);
    for (let tick = 0; tick < 130; tick += 1) {
      buffer.pushFrame(makeReplayFrame(tick));
    }

    const frames = buffer.getAllFrames();
    expect(frames).toHaveLength(REPLAY_BUFFER_CAPACITY);
    expect(frames.map((f) => f.tick)).toEqual(
      Array.from({ length: REPLAY_BUFFER_CAPACITY }, (_, idx) => 40 + idx),
    );
  });

  it('returns [] from extractKillcamSlice on an empty buffer', () => {
    const buffer = createReplayBuffer();
    expect(buffer.extractKillcamSlice(KILLCAM_PRE_FRAMES, KILLCAM_POST_FRAMES)).toEqual([]);
  });

  it('clamps postFrames cleanly to 0 when shotFired is the latest frame without undefined or duplicate entries', () => {
    const buffer = createReplayBuffer();
    for (let tick = 0; tick < 50; tick += 1) {
      buffer.pushFrame(
        makeReplayFrame(tick, tick === 49 ? { shotFired: true, shotOutcome: 'HIT' } : {}),
      );
    }

    const slice = buffer.extractKillcamSlice(KILLCAM_PRE_FRAMES, KILLCAM_POST_FRAMES);
    expect(slice).toHaveLength(KILLCAM_PRE_FRAMES + 1);
    expect(slice.every((f) => f !== undefined)).toBe(true);
    expect(slice.map((f) => f.tick)).toEqual(
      Array.from({ length: KILLCAM_PRE_FRAMES + 1 }, (_, idx) => 13 + idx),
    );
    expect(new Set(slice.map((f) => f.tick)).size).toBe(slice.length);
    expect(slice[slice.length - 1].shotFired).toBe(true);
  });

  it('clamps preFrames cleanly to [0..shotIndex] when shot occurs early (tick 5)', () => {
    const buffer = createReplayBuffer();
    for (let tick = 0; tick <= 5; tick += 1) {
      buffer.pushFrame(
        makeReplayFrame(tick, tick === 5 ? { shotFired: true, shotOutcome: 'BAITED_JIGGLE' } : {}),
      );
    }

    const slice = buffer.extractKillcamSlice(KILLCAM_PRE_FRAMES, KILLCAM_POST_FRAMES);
    expect(slice.map((f) => f.tick)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(slice[slice.length - 1].shotFired).toBe(true);
  });

  it('extracts exact [shotIndex - preFrames, shotIndex + postFrames] chronological slice across wrap-around boundary', () => {
    const buffer = createReplayBuffer(REPLAY_BUFFER_CAPACITY);
    const shotTick = 92; // Wraps past capacity 90; pre-frames span before & after wrap
    for (let tick = 0; tick < 120; tick += 1) {
      buffer.pushFrame(
        makeReplayFrame(tick, tick === shotTick ? { shotFired: true, shotOutcome: 'HIT' } : {}),
      );
    }

    const slice = buffer.extractKillcamSlice(KILLCAM_PRE_FRAMES, KILLCAM_POST_FRAMES);
    const expectedStart = shotTick - KILLCAM_PRE_FRAMES; // 56
    const expectedEnd = shotTick + KILLCAM_POST_FRAMES; // 110
    expect(slice).toHaveLength(KILLCAM_PRE_FRAMES + 1 + KILLCAM_POST_FRAMES);
    expect(slice.map((f) => f.tick)).toEqual(
      Array.from({ length: expectedEnd - expectedStart + 1 }, (_, idx) => expectedStart + idx),
    );
    expect(slice[KILLCAM_PRE_FRAMES].tick).toBe(shotTick);
    expect(slice[KILLCAM_PRE_FRAMES].shotFired).toBe(true);
  });

  it('falls back cleanly to the latest frame when no frame has shotFired === true', () => {
    const buffer = createReplayBuffer();
    for (let tick = 0; tick < 50; tick += 1) {
      buffer.pushFrame(makeReplayFrame(tick));
    }

    const slice = buffer.extractKillcamSlice(KILLCAM_PRE_FRAMES, KILLCAM_POST_FRAMES);
    expect(slice).toHaveLength(KILLCAM_PRE_FRAMES + 1);
    expect(slice[0].tick).toBe(13);
    expect(slice[slice.length - 1].tick).toBe(49);
  });

  it('clears count back to 0 and returns [] from extractKillcamSlice after resetBuffer()', () => {
    const buffer = createReplayBuffer();
    for (let tick = 0; tick < 25; tick += 1) {
      buffer.pushFrame(makeReplayFrame(tick, tick === 20 ? { shotFired: true } : {}));
    }
    expect(buffer.getCount()).toBe(25);

    buffer.resetBuffer();
    expect(buffer.getCount()).toBe(0);
    expect(buffer.getAllFrames()).toEqual([]);
    expect(buffer.extractKillcamSlice()).toEqual([]);
  });
});

describe('Match flow, role swapping, stats, and Match Point (Bo5 & Blitz)', () => {
  it('initializes standard Bo5 match state correctly', () => {
    const match = createMatchState({ mode: '2P_DUEL', blitz: false, seed: 42 });

    expect(match.roundNumber).toBe(1);
    expect(match.winTarget).toBe(BO5_WIN_TARGET);
    expect(match.winTarget).toBe(3);
    expect(match.p1Role).toBe('ANCHOR');
    expect(match.p2Role).toBe('RUNNER');
    expect(match.isMatchPoint).toBe(false);
    expect(match.winnerPlayer).toBeNull();
    expect(match.round.durationMs).toBe(ROUND_DURATION_MS);
    expect(match.round.timeRemainingMs).toBe(8000);
  });

  it('swaps P1 and P2 roles automatically each round and enters SWAP_BANNER for 1400ms', () => {
    let match = createMatchState({ mode: '2P_DUEL', blitz: false, seed: 42 });

    // Round 1 finishes (Anchor P1 wins by timeout)
    match = {
      ...match,
      round: stepRound(match.round, EMPTY_INPUT, match.round.durationMs),
    };
    match = advanceMatchRound(match);

    expect(match.roundNumber).toBe(2);
    expect(match.p1Role).toBe('RUNNER');
    expect(match.p2Role).toBe('ANCHOR');
    expect(match.phase).toBe('SWAP_BANNER');
    expect(match.phaseTimerMs).toBe(ROLE_SWAP_BANNER_MS);
    expect(match.phaseTimerMs).toBe(1400);

    // Round 2 finishes (Runner P1 wins by jiggle bait) -> swaps back for Round 3
    match = {
      ...match,
      phase: 'ACTIVE',
      round: stepRound(match.round, makeInput({ jiggle: true, fire: true }), JIGGLE_PEAK_MS),
    };
    match = advanceMatchRound(match);

    expect(match.roundNumber).toBe(3);
    expect(match.p1Role).toBe('ANCHOR');
    expect(match.p2Role).toBe('RUNNER');
    expect(match.phase).toBe('SWAP_BANNER');
    expect(match.phaseTimerMs).toBe(ROLE_SWAP_BANNER_MS);
  });

  it('tracks cleanHits and minimum fastestReactionMs for the Anchor player across hits', () => {
    let match = createMatchState({ mode: '2P_DUEL', blitz: false, seed: 42 });

    // Round 1: P1 is ANCHOR, hits at 190ms
    match = {
      ...match,
      round: stepRound(match.round, makeInput({ swing: true, fire: true }), 190),
    };
    match = advanceMatchRound(match);
    expect(match.stats.P1.cleanHits).toBe(1);
    expect(match.stats.P1.fastestReactionMs).toBe(190);
    expect(match.stats.P1.roundsWon).toBe(1);

    // Round 2: P2 is ANCHOR, loses to Runner P1 jiggle bait
    match = {
      ...match,
      phase: 'ACTIVE',
      round: stepRound(match.round, makeInput({ jiggle: true, fire: true }), JIGGLE_PEAK_MS),
    };
    match = advanceMatchRound(match);
    expect(match.stats.P2.cleanHits).toBe(0);
    expect(match.stats.P2.fastestReactionMs).toBeNull();

    // Round 3: P1 is ANCHOR again, hits faster at 135ms -> fastestReactionMs updates to 135
    match = {
      ...match,
      phase: 'ACTIVE',
      round: stepRound(match.round, makeInput({ swing: true, fire: true }), 135),
    };
    match = advanceMatchRound(match);
    expect(match.stats.P1.cleanHits).toBe(2);
    expect(match.stats.P1.fastestReactionMs).toBe(135);
    expect(match.phase).toBe('MATCH_OVER');
  });

  it('tracks baitsLanded, currentBaitStreak, and preserves maxBaitStreak on Runner loss', () => {
    let match = createMatchState({ mode: '2P_DUEL', blitz: false, seed: 42 });

    // Round 1: P2 (RUNNER) wins via BAITED_JIGGLE -> P2 streak = 1
    match = {
      ...match,
      round: stepRound(match.round, makeInput({ jiggle: true, fire: true }), JIGGLE_PEAK_MS),
    };
    match = advanceMatchRound(match);
    expect(match.stats.P2.baitsLanded).toBe(1);
    expect(match.stats.P2.currentBaitStreak).toBe(1);
    expect(match.stats.P2.maxBaitStreak).toBe(1);

    // Round 2: P1 (RUNNER) wins via BAITED_DECOY -> P1 streak = 1
    match = {
      ...match,
      phase: 'ACTIVE',
      round: stepRound(match.round, makeInput({ decoy: true, fire: true }), 105),
    };
    match = advanceMatchRound(match);
    expect(match.stats.P1.baitsLanded).toBe(1);
    expect(match.stats.P1.currentBaitStreak).toBe(1);
    expect(match.stats.P1.maxBaitStreak).toBe(1);

    // Round 3: P2 (RUNNER) wins via BAITED_DECOY -> P2 streak = 2, max = 2
    match = {
      ...match,
      phase: 'ACTIVE',
      round: stepRound(match.round, makeInput({ decoy: true, fire: true }), 105),
    };
    match = advanceMatchRound(match);
    expect(match.stats.P2.baitsLanded).toBe(2);
    expect(match.stats.P2.currentBaitStreak).toBe(2);
    expect(match.stats.P2.maxBaitStreak).toBe(2);

    // Round 4: P1 (RUNNER) wins by CROSSED -> score is 2-2 (Sudden Death)
    match = {
      ...match,
      phase: 'ACTIVE',
      round: stepRound(match.round, makeInput({ swing: true }), SWING_DURATION_MS),
    };
    match = advanceMatchRound(match);
    expect(match.stats.P1.roundsWon).toBe(2);
    expect(match.stats.P2.roundsWon).toBe(2);
    expect(match.stats.P1.currentBaitStreak).toBe(1);

    // Round 5 (2-2): P2 (RUNNER) loses by HIT -> P2 currentBaitStreak resets to 0, maxBaitStreak stays 2
    match = {
      ...match,
      phase: 'ACTIVE',
      round: stepRound(match.round, makeInput({ swing: true, fire: true }), 160),
    };
    match = advanceMatchRound(match);
    expect(match.stats.P2.baitsLanded).toBe(2);
    expect(match.stats.P2.currentBaitStreak).toBe(0);
    expect(match.stats.P2.maxBaitStreak).toBe(2);
    expect(match.winnerPlayer).toBe('P1');
  });

  it('activates Match Point sudden death with 6500ms clock at 2-2 in Bo5', () => {
    let match = createMatchState({ mode: '2P_DUEL', blitz: false, seed: 42 });

    // R1: P1 (ANCHOR) wins (1-0)
    match = { ...match, round: stepRound(match.round, EMPTY_INPUT, match.round.durationMs) };
    match = advanceMatchRound(match);
    expect(match.isMatchPoint).toBe(false);

    // R2: P2 (ANCHOR) wins (1-1)
    match = { ...match, phase: 'ACTIVE', round: stepRound(match.round, EMPTY_INPUT, match.round.durationMs) };
    match = advanceMatchRound(match);
    expect(match.isMatchPoint).toBe(false);

    // R3: P1 (ANCHOR) wins (2-1)
    match = { ...match, phase: 'ACTIVE', round: stepRound(match.round, EMPTY_INPUT, match.round.durationMs) };
    match = advanceMatchRound(match);
    expect(match.isMatchPoint).toBe(false);

    // R4: P2 (ANCHOR) wins (2-2) -> sudden death Match Point!
    match = { ...match, phase: 'ACTIVE', round: stepRound(match.round, EMPTY_INPUT, match.round.durationMs) };
    match = advanceMatchRound(match);

    expect(match.stats.P1.roundsWon).toBe(2);
    expect(match.stats.P2.roundsWon).toBe(2);
    expect(match.roundNumber).toBe(5);
    expect(match.isMatchPoint).toBe(true);
    expect(match.round.durationMs).toBe(MATCH_POINT_DURATION_MS);
    expect(match.round.timeRemainingMs).toBe(6500);
  });

  it('supports Blitz mode (winTarget = 2, 6000ms clock) and sets Match Point at 1-1', () => {
    let match = createMatchState({ mode: '2P_DUEL', blitz: true, seed: 42 });
    expect(match.winTarget).toBe(BLITZ_WIN_TARGET);
    expect(match.winTarget).toBe(2);
    expect(match.round.durationMs).toBe(BLITZ_ROUND_DURATION_MS);
    expect(match.round.timeRemainingMs).toBe(6000);

    // R1: P1 (ANCHOR) wins (1-0)
    match = { ...match, round: stepRound(match.round, EMPTY_INPUT, match.round.durationMs) };
    match = advanceMatchRound(match);
    expect(match.isMatchPoint).toBe(false);
    expect(match.round.durationMs).toBe(6000);

    // R2: P2 (ANCHOR) wins (1-1) -> Blitz Match Point with 6000ms duration
    match = { ...match, phase: 'ACTIVE', round: stepRound(match.round, EMPTY_INPUT, match.round.durationMs) };
    match = advanceMatchRound(match);
    expect(match.stats.P1.roundsWon).toBe(1);
    expect(match.stats.P2.roundsWon).toBe(1);
    expect(match.isMatchPoint).toBe(true);
    expect(match.round.durationMs).toBe(BLITZ_ROUND_DURATION_MS);
    expect(match.round.timeRemainingMs).toBe(6000);

    // R3: P2 (RUNNER) crosses to win 2-1 -> MATCH_OVER
    match = { ...match, phase: 'ACTIVE', round: stepRound(match.round, makeInput({ swing: true }), SWING_DURATION_MS) };
    match = advanceMatchRound(match);
    expect(match.phase).toBe('MATCH_OVER');
    expect(match.winnerPlayer).toBe('P2');
  });

  it('transitions to MATCH_OVER on winTarget (3 in Bo5) and stops swapping into new rounds', () => {
    let match = createMatchState({ mode: '2P_DUEL', blitz: false, seed: 42 });

    // R1: P1 (ANCHOR) wins (1-0)
    match = { ...match, round: stepRound(match.round, makeInput({ swing: true, fire: true }), 160) };
    match = advanceMatchRound(match);

    // R2: P1 (RUNNER) wins (2-0)
    match = { ...match, phase: 'ACTIVE', round: stepRound(match.round, makeInput({ swing: true }), SWING_DURATION_MS) };
    match = advanceMatchRound(match);

    // R3: P1 (ANCHOR) wins (3-0) -> MATCH_OVER, roles do not swap to R4
    match = { ...match, phase: 'ACTIVE', round: stepRound(match.round, EMPTY_INPUT, match.round.durationMs) };
    const roleBeforeMatchOver = match.p1Role;
    const roundBeforeMatchOver = match.roundNumber;
    const finishedMatch = advanceMatchRound(match);

    expect(finishedMatch.phase).toBe('MATCH_OVER');
    expect(finishedMatch.winnerPlayer).toBe('P1');
    expect(finishedMatch.stats.P1.roundsWon).toBe(3);
    expect(finishedMatch.roundNumber).toBe(roundBeforeMatchOver);
    expect(finishedMatch.p1Role).toBe(roleBeforeMatchOver);

    // Calling advanceMatchRound again on MATCH_OVER returns match unchanged
    expect(advanceMatchRound(finishedMatch)).toBe(finishedMatch);
  });
});

describe('Pro-Tendency AI (proAi.ts)', () => {
  it('exposes valid DEFAULT_PRO_PROFILE quantiles, bait resistance, and positive pacing weights', () => {
    const { p10, p25, p50, p75, p90 } = DEFAULT_PRO_PROFILE.anchorReactionMs;
    expect(p10).toBeLessThanOrEqual(p25);
    expect(p25).toBeLessThanOrEqual(p50);
    expect(p50).toBeLessThanOrEqual(p75);
    expect(p75).toBeLessThanOrEqual(p90);

    expect(DEFAULT_PRO_PROFILE.anchorBaitResistance).toBeGreaterThanOrEqual(0);
    expect(DEFAULT_PRO_PROFILE.anchorBaitResistance).toBeLessThanOrEqual(1);

    expect(DEFAULT_PRO_PROFILE.runnerPacing.jiggleWeight).toBeGreaterThan(0);
    expect(DEFAULT_PRO_PROFILE.runnerPacing.decoyWeight).toBeGreaterThan(0);
    expect(DEFAULT_PRO_PROFILE.runnerPacing.swingWeight).toBeGreaterThan(0);
    expect(DEFAULT_PRO_PROFILE.runnerPacing.lateClockSwingBoost).toBeGreaterThanOrEqual(0);
  });

  it('keeps sampleReactionDelayMs within [p10, p90] and deterministic for equal seeds', () => {
    const { p10, p90 } = DEFAULT_PRO_PROFILE.anchorReactionMs;
    const rngA = createPrng(2026);
    const rngB = createPrng(2026);

    const samplesA = Array.from({ length: 100 }, () => sampleReactionDelayMs(DEFAULT_PRO_PROFILE, rngA));
    const samplesB = Array.from({ length: 100 }, () => sampleReactionDelayMs(DEFAULT_PRO_PROFILE, rngB));

    expect(samplesA).toEqual(samplesB);
    for (const ms of samplesA) {
      expect(ms).toBeGreaterThanOrEqual(p10);
      expect(ms).toBeLessThanOrEqual(p90);
    }

    // Boundary PRNG edge values map cleanly to p10 and p90
    expect(sampleReactionDelayMs(DEFAULT_PRO_PROFILE, () => 0)).toBe(p10);
    expect(sampleReactionDelayMs(DEFAULT_PRO_PROFILE, () => 0.999999)).toBe(p90);
  });

  it('produces identical full-round decisions for equal seeds and varies across different seeds', () => {
    const runSimulatedMatchTrace = (seed: number): string[] => {
      const ai = createProAiController(DEFAULT_PRO_PROFILE, seed);
      const trace: string[] = [];

      for (let roundNumber = 1; roundNumber <= 5; roundNumber += 1) {
        let round = createRoundState(ROUND_DURATION_MS);
        while (!round.finished) {
          const runnerCmd = ai.decideRunner(round, roundNumber);
          const fire = ai.decideAnchor(round);
          trace.push(
            `${roundNumber}:${round.tick}:${Number(runnerCmd.jiggle)}${Number(runnerCmd.decoy)}${Number(runnerCmd.swing)}${Number(fire)}`,
          );
          round = stepRound(round, { ...runnerCmd, fire }, FIXED_DT_MS);
        }
      }
      return trace;
    };

    const traceSeed42A = runSimulatedMatchTrace(42);
    const traceSeed42B = runSimulatedMatchTrace(42);
    const traceSeed999 = runSimulatedMatchTrace(999);

    expect(traceSeed42A).toEqual(traceSeed42B);
    expect(traceSeed42A).not.toEqual(traceSeed999);
  });

  it('strictly obeys runner action legality, cooldown, and decoy charge bounds across 12 full simulated rounds', () => {
    const ai = createProAiController(DEFAULT_PRO_PROFILE, 777);

    // Direct state guard checks
    const baseRound = createRoundState();
    const cooldownRound: RoundState = { ...baseRound, tick: 1, jiggleCooldownMs: 250, decoyCharges: 0, decoyActive: true };
    for (let i = 0; i < 20; i += 1) {
      const cmd = ai.decideRunner({ ...cooldownRound, tick: i + 1 }, 1);
      expect(cmd.jiggle).toBe(false);
      expect(cmd.decoy).toBe(false);
    }

    const midSwingRound: RoundState = { ...baseRound, tick: 5, runnerAction: 'FULL_SWING' };
    expect(ai.decideRunner(midSwingRound, 1)).toEqual({
      jiggle: false,
      decoy: false,
      swing: false,
    });

    // 12 full simulated 60 Hz rounds
    for (let r = 1; r <= 12; r += 1) {
      const roundAi = createProAiController(DEFAULT_PRO_PROFILE, 1000 + r);
      let round = createRoundState(ROUND_DURATION_MS);

      while (!round.finished) {
        const cmd = roundAi.decideRunner(round, r);

        // Never jiggle and swing on the same tick
        expect(cmd.jiggle && cmd.swing).toBe(false);

        if (cmd.jiggle) {
          expect(round.jiggleCooldownMs).toBe(0);
          expect(round.runnerAction).toBe('IDLE');
        }
        if (cmd.decoy) {
          expect(round.decoyCharges).toBeGreaterThan(0);
          expect(round.decoyActive).toBe(false);
          expect(round.runnerAction).not.toBe('FULL_SWING');
        }
        if (cmd.swing) {
          expect(round.runnerAction).toBe('IDLE');
        }

        const fire = roundAi.decideAnchor(round);
        round = stepRound(round, { ...cmd, fire }, FIXED_DT_MS);
      }
    }
  });

  it('never fires when anchorAmmo === 0 or finished === true, and hits FULL_SWING within pro reaction window', () => {
    const ai = createProAiController(DEFAULT_PRO_PROFILE, 123);

    const emptyAmmoRound: RoundState = {
      ...createRoundState(),
      tick: 10,
      runnerAction: 'FULL_SWING',
      actionElapsedMs: 250,
      anchorAmmo: 0,
    };
    expect(ai.decideAnchor(emptyAmmoRound)).toBe(false);

    const finishedRound: RoundState = {
      ...createRoundState(),
      tick: 11,
      runnerAction: 'FULL_SWING',
      actionElapsedMs: 250,
      finished: true,
    };
    expect(ai.decideAnchor(finishedRound)).toBe(false);

    // Run a deterministic FULL_SWING vs AI Anchor (with p50 profile so targetReactionMs = 185ms hits core [86, 234])
    const midWindowProfile = {
      ...DEFAULT_PRO_PROFILE,
      anchorReactionMs: { p10: 170, p25: 180, p50: 185, p75: 195, p90: 210 },
    };
    const shooterAi = createProAiController(midWindowProfile, 55);
    let round = createRoundState();
    let fired = false;

    for (let tick = 0; tick < 40 && !round.finished; tick += 1) {
      const fire = shooterAi.decideAnchor(round);
      if (fire) {
        fired = true;
      }
      round = stepRound(
        round,
        makeInput({ swing: tick === 0, fire }),
        FIXED_DT_MS,
      );
    }

    expect(fired).toBe(true);
    expect(round.finished).toBe(true);
    expect(round.outcome).toBe('HIT');
    expect(round.winnerRole).toBe('ANCHOR');
    expect(round.reactionMs).toBeGreaterThanOrEqual(170);
    expect(round.reactionMs).toBeLessThanOrEqual(234);
  });
});

function createMemoryStorage(initialRaw?: string): StorageLike & { store: Map<string, string> } {
  const store = new Map<string, string>();
  if (initialRaw !== undefined) {
    store.set(BOOTH_STATS_STORAGE_KEY, initialRaw);
  }
  return {
    store,
    getItem(k: string): string | null {
      return store.get(k) ?? null;
    },
    setItem(k: string, v: string): void {
      store.set(k, v);
    },
    removeItem(k: string): void {
      store.delete(k);
    },
  };
}

describe('Storage & Leaderboard Recovery (storage.ts)', () => {
  it.each([
    { label: 'invalid JSON syntax', raw: '{not valid json' },
    { label: 'JSON null', raw: 'null' },
    { label: 'JSON array', raw: '[1,2,3]' },
    {
      label: 'wrong-typed fields',
      raw: JSON.stringify({
        leaderboard: 'bad',
        proWins: 'NaN',
        crowdWins: -5,
        muted: 123,
        liveProProfile: { tag: 99 },
      }),
    },
  ])('recovers safely to default BoothStats for $label without throwing', ({ raw }) => {
    const storage = createMemoryStorage(raw);
    const stats = loadBoothStats(storage);

    expect(stats).toEqual({
      leaderboard: [],
      proWins: 0,
      crowdWins: 0,
      muted: false,
      liveProProfile: null,
    });
  });

  it('survives a blocked StorageLike throwing SecurityError on getItem and setItem', () => {
    const blockedStorage: StorageLike = {
      getItem(): string | null {
        throw new Error('SecurityError: blocked');
      },
      setItem(): void {
        throw new Error('SecurityError: blocked');
      },
    };

    expect(() => loadBoothStats(blockedStorage)).not.toThrow();
    expect(loadBoothStats(blockedStorage)).toEqual({
      leaderboard: [],
      proWins: 0,
      crowdWins: 0,
      muted: false,
      liveProProfile: null,
    });

    expect(() =>
      saveMatchResult(
        { tag: 'KIOSK', fastestMs: 175, baitStreak: 2, winnerSide: 'CROWD' },
        blockedStorage,
      ),
    ).not.toThrow();

    const saved = saveMatchResult(
      { tag: 'KIOSK', fastestMs: 175, baitStreak: 2, winnerSide: 'CROWD' },
      blockedStorage,
    );
    expect(saved.crowdWins).toBe(1);
    expect(saved.leaderboard).toHaveLength(1);

    expect(() => saveLiveProProfile(DEFAULT_PRO_PROFILE, blockedStorage)).not.toThrow();
    expect(() => saveMutePreference(true, blockedStorage)).not.toThrow();
  });

  it('adds leaderboard entry for 2P_DUEL (winnerSide: null) without changing proWins or crowdWins', () => {
    const storage = createMemoryStorage();
    const afterDuel = saveMatchResult(
      { tag: 'DUELIST', fastestMs: 162, baitStreak: 3, winnerSide: null },
      storage,
    );

    expect(afterDuel.proWins).toBe(0);
    expect(afterDuel.crowdWins).toBe(0);
    expect(afterDuel.leaderboard).toHaveLength(1);
    expect(afterDuel.leaderboard[0]).toMatchObject({
      tag: 'DUELIST',
      fastestMs: 162,
      baitStreak: 3,
      vsProWon: false,
    });
  });

  it('tracks PRO/CROWD wins, caps leaderboard at Top 10, and sorts ascending by fastestMs', () => {
    const storage = createMemoryStorage();
    const reactionTimes = [245, 198, 310, 152, 220, 184, 275, 165, 290, 205, 148, 260];

    for (let i = 0; i < reactionTimes.length; i += 1) {
      saveMatchResult(
        {
          tag: `P${i + 1}`,
          fastestMs: reactionTimes[i],
          baitStreak: i % 4,
          winnerSide: i % 3 === 0 ? 'PRO' : 'CROWD',
        },
        storage,
      );
    }

    const loaded = loadBoothStats(storage);
    // 12 entries: indices 0, 3, 6, 9 => 4 PRO wins; remaining 8 => CROWD wins
    expect(loaded.proWins).toBe(4);
    expect(loaded.crowdWins).toBe(8);
    expect(loaded.leaderboard).toHaveLength(10);

    const expectedTop10 = [...reactionTimes].sort((a, b) => a - b).slice(0, 10);
    expect(loaded.leaderboard.map((entry) => entry.fastestMs)).toEqual(expectedTop10);
  });

  it('persists and resets liveProProfile cleanly and sanitizes invalid stored profiles to null', () => {
    const storage = createMemoryStorage();
    const liveProfile: ProTimingProfile = {
      ...DEFAULT_PRO_PROFILE,
      tag: 'LIVE PRO GHOST',
      isLiveCapture: true,
    };

    const persisted = saveLiveProProfile(liveProfile, storage);
    expect(persisted.liveProProfile).toEqual(liveProfile);
    expect(loadBoothStats(storage).liveProProfile).toEqual(liveProfile);

    const reset = saveLiveProProfile(null, storage);
    expect(reset.liveProProfile).toBeNull();
    expect(loadBoothStats(storage).liveProProfile).toBeNull();

    // Corrupt stored liveProProfile with non-positive quantile -> sanitized to null
    const badProfileStorage = createMemoryStorage(
      JSON.stringify({
        leaderboard: [],
        proWins: 2,
        crowdWins: 1,
        muted: true,
        liveProProfile: {
          ...liveProfile,
          anchorReactionMs: { p10: -10, p25: 170, p50: 185, p75: 200, p90: 220 },
        },
      }),
    );
    const sanitized = loadBoothStats(badProfileStorage);
    expect(sanitized.proWins).toBe(2);
    expect(sanitized.crowdWins).toBe(1);
    expect(sanitized.muted).toBe(true);
    expect(sanitized.liveProProfile).toBeNull();
  });
});

describe('Offline QR Scorecard Matrix (qrCanvas.ts)', () => {
  const EXPECTED_FINDER_7X7 = [
    [true, true, true, true, true, true, true],
    [true, false, false, false, false, false, true],
    [true, false, true, true, true, false, true],
    [true, false, true, true, true, false, true],
    [true, false, true, true, true, false, true],
    [true, false, false, false, false, false, true],
    [true, true, true, true, true, true, true],
  ];

  function extractBlock(
    matrix: boolean[][],
    startRow: number,
    startCol: number,
    size: number,
  ): boolean[][] {
    return matrix
      .slice(startRow, startRow + size)
      .map((row) => row.slice(startCol, startCol + size));
  }

  it('wraps every generated QR matrix in a 4-module false quiet zone border', () => {
    for (const payload of [
      'SHUTTERBLINK|P1|165ms|BAITS:2',
      'SHUTTERBLINK|CROWD_CHAMP|158ms|BAITS:4|MODE:PRO',
      'SHUTTERBLINK|VERY_LONG_BOOTH_TAG_SCORE_LINE|144ms|BAITS:9|VS_PRO_VICTORY_1234',
    ]) {
      const matrix = generateQrMatrix(payload);
      const size = matrix.length;
      expect(matrix.every((row) => row.length === size)).toBe(true);

      for (let r = 0; r < size; r += 1) {
        for (let c = 0; c < size; c += 1) {
          if (r < 4 || r >= size - 4 || c < 4 || c >= size - 4) {
            expect(matrix[r][c], `Quiet zone (${r},${c}) must be false`).toBe(false);
          }
        }
      }
    }
  });

  it('places exact 7x7 finder patterns at top-left, top-right, and bottom-left inside quiet zone', () => {
    for (const payload of ['SHORT', 'A'.repeat(40), 'B'.repeat(65)]) {
      const matrix = generateQrMatrix(payload);
      const size = matrix.length;

      expect(extractBlock(matrix, 4, 4, 7)).toEqual(EXPECTED_FINDER_7X7);
      expect(extractBlock(matrix, 4, size - 11, 7)).toEqual(EXPECTED_FINDER_7X7);
      expect(extractBlock(matrix, size - 11, 4, 7)).toEqual(EXPECTED_FINDER_7X7);
    }
  });

  it.each([
    { label: 'short (<= 32 bytes -> V2)', payload: 'SHUTTERBLINK|P1|165ms|BAITS:1', expectedSize: 33 },
    { label: 'exact 32 bytes (V2)', payload: 'X'.repeat(32), expectedSize: 33 },
    { label: 'medium (33..53 bytes -> V3)', payload: 'X'.repeat(33), expectedSize: 37 },
    { label: 'exact 53 bytes (V3)', payload: 'X'.repeat(53), expectedSize: 37 },
    { label: 'long (54..78 bytes -> V4)', payload: 'X'.repeat(54), expectedSize: 41 },
    { label: 'exact 78 bytes (V4)', payload: 'X'.repeat(78), expectedSize: 41 },
  ])('auto-selects QR version matrix size for $label', ({ payload, expectedSize }) => {
    const matrix = generateQrMatrix(payload);
    expect(matrix).toHaveLength(expectedSize);
    expect(matrix[0]).toHaveLength(expectedSize);
  });

  it('truncates payloads over 78 bytes cleanly to V4 (41x41) and stays deterministic', () => {
    const oversizedPayload = 'SHUTTERBLINK|' + 'Z'.repeat(120);
    const matrixA = generateQrMatrix(oversizedPayload);
    const matrixB = generateQrMatrix(oversizedPayload);

    expect(matrixA).toHaveLength(41);
    expect(matrixA[0]).toHaveLength(41);
    expect(matrixA).toEqual(matrixB);
  });
});

describe('Live Pro Capture (proCapture.ts)', () => {
  it('falls back to DEFAULT_PRO_PROFILE reaction quantiles on 0 hits and uses C9 GUEST PRO for blank tag', () => {
    const samples = createEmptyProCaptureSamples();
    const profile = buildCapturedProProfile('   ', samples);

    expect(profile.tag).toBe('C9 GUEST PRO');
    expect(profile.isLiveCapture).toBe(true);
    expect(profile.anchorReactionMs).toEqual(DEFAULT_PRO_PROFILE.anchorReactionMs);
  });

  it('constructs clamped p50 and monotonic spread on 1 clean hit', () => {
    const session = createProCaptureSession('GUEST ACE', 3);
    expect(session.tag).toBe('GUEST ACE');

    const hitRound = stepRound(
      createRoundState(),
      makeInput({ swing: true, fire: true }),
      160,
    );
    recordRoundResult(session, 'ANCHOR', hitRound);

    const profile = buildCapturedProProfile(session.tag, session.samples);
    const { p10, p25, p50, p75, p90 } = profile.anchorReactionMs;

    expect(p50).toBe(160);
    expect(p10).toBeLessThanOrEqual(p25);
    expect(p25).toBeLessThanOrEqual(p50);
    expect(p50).toBeLessThanOrEqual(p75);
    expect(p75).toBeLessThanOrEqual(p90);

    // Extreme low/high single hit clamps p50 into [120, 350]
    const lowSamples = { ...createEmptyProCaptureSamples(), reactionTimesMs: [60] };
    expect(buildCapturedProProfile('FAST', lowSamples).anchorReactionMs.p50).toBe(120);

    const highSamples = { ...createEmptyProCaptureSamples(), reactionTimesMs: [500] };
    expect(buildCapturedProProfile('SLOW', highSamples).anchorReactionMs.p50).toBe(350);
  });

  it('computes monotonic quantiles on >= 2 clean hits and updates runner pacing from recorded actions', () => {
    const session = createProCaptureSession('PRO VISITOR', 3);
    recordRoundAction(session, 'jiggle', 5000);
    recordRoundAction(session, 'decoy', 4200);
    recordRoundAction(session, 'swing', 2100);

    const hitA = stepRound(createRoundState(), makeInput({ swing: true, fire: true }), 140);
    const hitB = stepRound(createRoundState(), makeInput({ swing: true, fire: true }), 200);
    const hitC = stepRound(createRoundState(), makeInput({ swing: true, fire: true }), 175);
    recordRoundResult(session, 'ANCHOR', hitA);
    recordRoundResult(session, 'ANCHOR', hitB);
    recordRoundResult(session, 'ANCHOR', hitC);

    const profile = buildCapturedProProfile(session.tag, session.samples);
    const { p10, p25, p50, p75, p90 } = profile.anchorReactionMs;

    expect(session.completedRounds).toBe(3);
    expect(p10).toBeLessThanOrEqual(p25);
    expect(p25).toBeLessThanOrEqual(p50);
    expect(p50).toBeLessThanOrEqual(p75);
    expect(p75).toBeLessThanOrEqual(p90);
    expect(profile.runnerPacing.swingWeight).toBeGreaterThan(0);
  });
});

describe('Idle Attract Bot (attractBot.ts)', () => {
  it('triggers only on TITLE or MATCH_OVER when idle >= 15000ms and no modal is open', () => {
    expect(shouldTriggerAttract('TITLE', IDLE_ATTRACT_TIMEOUT_MS, false)).toBe(true);
    expect(shouldTriggerAttract('MATCH_OVER', IDLE_ATTRACT_TIMEOUT_MS + 500, false)).toBe(true);
    expect(shouldTriggerAttract('TITLE', IDLE_ATTRACT_TIMEOUT_MS - 1, false)).toBe(false);
    expect(shouldTriggerAttract('TITLE', IDLE_ATTRACT_TIMEOUT_MS, true)).toBe(false);
    expect(shouldTriggerAttract('ACTIVE', IDLE_ATTRACT_TIMEOUT_MS, false)).toBe(false);
    expect(shouldTriggerAttract('KILLCAM', IDLE_ATTRACT_TIMEOUT_MS, false)).toBe(false);
  });

  it('produces deterministic legal inputs from createAttractDuo + stepAttractInputs', () => {
    const runAttractTrace = (seed: number): string[] => {
      const duo = createAttractDuo(DEFAULT_PRO_PROFILE, seed);
      let match = createMatchState({ mode: 'ATTRACT_BOT', blitz: false, seed });
      const trace: string[] = [];

      for (let tick = 0; tick < 180 && !match.round.finished; tick += 1) {
        const input = stepAttractInputs(duo, match);
        expect(input.jiggle && input.swing).toBe(false);
        if (input.jiggle) {
          expect(match.round.jiggleCooldownMs).toBe(0);
          expect(match.round.runnerAction).toBe('IDLE');
        }
        if (input.decoy) {
          expect(match.round.decoyCharges).toBeGreaterThan(0);
          expect(match.round.runnerAction).not.toBe('FULL_SWING');
        }
        trace.push(
          `${tick}:${Number(input.jiggle)}${Number(input.decoy)}${Number(input.swing)}${Number(input.fire)}`,
        );
        match = {
          ...match,
          round: stepRound(match.round, input, FIXED_DT_MS),
        };
      }
      return trace;
    };

    expect(runAttractTrace(808)).toEqual(runAttractTrace(808));
    expect(runAttractTrace(808)).not.toEqual(runAttractTrace(909));
  });
});

describe('Procedural Web Audio (synthAudio.ts)', () => {
  it('runs safely in headless Node without AudioContext across unlock, mute, and all 6 synths', () => {
    const synth = createSynthAudio(false);

    expect(synth.isMuted()).toBe(false);
    expect(() => synth.unlock()).not.toThrow();
    expect(() => synth.playTickWarning()).not.toThrow();
    expect(() => synth.playJiggle()).not.toThrow();
    expect(() => synth.playHoloDecoy()).not.toThrow();
    expect(() => synth.playRailShot(true)).not.toThrow();
    expect(() => synth.playRailShot(false)).not.toThrow();
    expect(() => synth.playSlowMoEnter()).not.toThrow();
    expect(() => synth.playRoundEnd(true)).not.toThrow();
    expect(() => synth.playRoundEnd(false)).not.toThrow();

    synth.setMuted(true);
    expect(synth.isMuted()).toBe(true);
    expect(() => synth.playRailShot(true)).not.toThrow();
  });
});
