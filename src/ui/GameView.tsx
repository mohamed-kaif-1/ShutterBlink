import { useCallback, useEffect, useRef, useState } from 'react';
import { createSynthAudio, type SynthAudio } from '../audio/synthAudio';
import {
  createAttractDuo,
  shouldTriggerAttract,
  stepAttractInputs,
  type AttractDuoControllers,
} from '../booth/attractBot';
import { publishBoothMessage } from '../booth/broadcastSync';
import {
  buildCapturedProProfile,
  createProCaptureSession,
  recordRoundAction,
  recordRoundResult,
  type ProCaptureSession,
} from '../booth/proCapture';
import {
  FIXED_DT_MS,
  KILLCAM_DURATION_MS,
  KILLCAM_POST_FRAMES,
  KILLCAM_PRE_FRAMES,
  KILLCAM_SPEED,
  REPLAY_BUFFER_CAPACITY,
  SCRAMBLE_DURATION_MS,
  SIGHTLINE_X,
} from '../engine/constants';
import {
  createProAiController,
  DEFAULT_PRO_PROFILE,
  type ProAiController,
} from '../engine/proAi';
import { createReplayBuffer, type ReplayBuffer } from '../engine/replayBuffer';
import { advanceMatchRound, createMatchState, stepRound } from '../engine/simulation';
import {
  loadBoothStats,
  saveLiveProProfile,
  saveMatchResult,
  saveMutePreference,
} from '../engine/storage';
import type {
  GameMode,
  InputFrame,
  MatchPhase,
  MatchState,
  PlayerId,
  PlayerMatchStats,
  ProTimingProfile,
  ReplayFrame,
  Role,
  RoundOutcome,
  ShotOutcome,
} from '../engine/types';
import { renderArena } from '../render/canvasRenderer';
import {
  createEffectsState,
  stepEffects,
  triggerShotEffects,
  type EffectsState,
} from '../render/effects';
import { renderScorecardQr } from '../render/qrCanvas';

const ROUND_END_FLASH_MS = 900;

interface UiSnapshot {
  mode: GameMode;
  phase: MatchPhase;
  roundNumber: number;
  winTarget: number;
  blitz: boolean;
  p1Role: Role;
  p2Role: Role;
  isMatchPoint: boolean;
  stats: Record<PlayerId, PlayerMatchStats>;
  winnerPlayer: PlayerId | null;
  roundOutcome: RoundOutcome | null;
  roundWinnerRole: Role | null;
  reactionMs: number | null;
  missDistancePx: number;
}

function snapshotFromMatch(match: MatchState): UiSnapshot {
  return {
    mode: match.config.mode,
    phase: match.phase,
    roundNumber: match.roundNumber,
    winTarget: match.winTarget,
    blitz: match.config.blitz,
    p1Role: match.p1Role,
    p2Role: match.p2Role,
    isMatchPoint: match.isMatchPoint,
    stats: {
      P1: { ...match.stats.P1 },
      P2: { ...match.stats.P2 },
    },
    winnerPlayer: match.winnerPlayer,
    roundOutcome: match.round.outcome,
    roundWinnerRole: match.round.winnerRole,
    reactionMs: match.round.reactionMs,
    missDistancePx: match.round.missDistancePx,
  };
}

function resolveActiveProProfile(): ProTimingProfile {
  return loadBoothStats().liveProProfile ?? DEFAULT_PRO_PROFILE;
}

function createInitialTitleMatch(): MatchState {
  const match = createMatchState({
    mode: '2P_DUEL',
    blitz: false,
    seed: 1337,
  });
  match.phase = 'TITLE';
  return match;
}

function isShotOutcome(outcome: RoundOutcome | null): outcome is ShotOutcome {
  return (
    outcome === 'HIT' ||
    outcome === 'BAITED_JIGGLE' ||
    outcome === 'BAITED_DECOY' ||
    outcome === 'WHIFF_EMPTY'
  );
}

function getOutcomeCopy(
  outcome: RoundOutcome | null,
  reactionMs: number | null,
  missDistancePx: number,
): { title: string; detail: string; accent: string } {
  switch (outcome) {
    case 'HIT':
      return {
        title: 'CLEAN RAIL-BEAM HIT',
        detail: `Reaction: ${reactionMs ?? 0}ms · 0px error`,
        accent: 'text-[#00F0FF]',
      };
    case 'BAITED_JIGGLE':
      return {
        title: 'BAITED BY JIGGLE!',
        detail: `Missed by ${missDistancePx}px`,
        accent: 'text-[#FFB800]',
      };
    case 'BAITED_DECOY':
      return {
        title: 'BAITED BY HOLO-DECOY!',
        detail: `Missed by ${missDistancePx}px`,
        accent: 'text-[#E879F9]',
      };
    case 'WHIFF_EMPTY':
      return {
        title: 'SHOT INTO EMPTY GAP',
        detail: `Missed by ${missDistancePx}px`,
        accent: 'text-[#FF3366]',
      };
    case 'CROSSED':
      return {
        title: 'RUNNER CROSSED SAFE',
        detail: 'Reached Safe Zone intact',
        accent: 'text-[#00F0FF]',
      };
    case 'TIMEOUT':
      return {
        title: 'CLOCK EXPIRED — ANCHOR HOLDS',
        detail: 'Runner failed to cross in time',
        accent: 'text-[#00AEEF]',
      };
    default:
      return {
        title: 'ROUND COMPLETE',
        detail: '',
        accent: 'text-white',
      };
  }
}

export default function GameView() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const qrCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasSizeRef = useRef<{ width: number; height: number; dpr: number }>({
    width: 1280,
    height: 600,
    dpr: 1,
  });

  const matchRef = useRef<MatchState>(createInitialTitleMatch());
  const effectsRef = useRef<EffectsState>(createEffectsState());
  const replayBufferRef = useRef<ReplayBuffer>(createReplayBuffer(REPLAY_BUFFER_CAPACITY));
  const proAiRef = useRef<ProAiController | null>(null);
  const attractDuoRef = useRef<AttractDuoControllers | null>(null);
  const attractRematchTimerRef = useRef<number>(0);
  const lastInteractionTimeRef = useRef<number>(performance.now());
  const captureSessionRef = useRef<ProCaptureSession | null>(null);
  const showCaptureModalRef = useRef<boolean>(false);
  const matchSavedRef = useRef<boolean>(false);
  const killcamSliceRef = useRef<ReplayFrame[]>([]);
  const killcamElapsedRef = useRef<number>(0);
  const lastWarningBucketRef = useRef<number>(6);
  const pendingInputRef = useRef<InputFrame>({
    jiggle: false,
    decoy: false,
    swing: false,
    fire: false,
  });

  const [muted, setMuted] = useState<boolean>(() => loadBoothStats().muted);
  const [selectedMode, setSelectedMode] = useState<GameMode>('2P_DUEL');
  const [blitz, setBlitz] = useState<boolean>(false);
  const [activeProfile, setActiveProfile] = useState<ProTimingProfile>(() =>
    resolveActiveProProfile(),
  );
  const [showCaptureModal, setShowCaptureModal] = useState<boolean>(false);
  const [captureTagInput, setCaptureTagInput] = useState<string>('C9 GUEST PRO');
  const [isCaptureRun, setIsCaptureRun] = useState<boolean>(false);
  const [captureNotice, setCaptureNotice] = useState<string | null>(null);

  const selectedModeRef = useRef<GameMode>(selectedMode);
  const blitzRef = useRef<boolean>(blitz);
  selectedModeRef.current = selectedMode;
  blitzRef.current = blitz;
  showCaptureModalRef.current = showCaptureModal;
  const synthRef = useRef<SynthAudio | null>(null);
  if (synthRef.current === null) {
    synthRef.current = createSynthAudio(muted);
  }

  const [ui, setUi] = useState<UiSnapshot>(() => snapshotFromMatch(matchRef.current));

  const syncUi = useCallback(() => {
    setUi(snapshotFromMatch(matchRef.current));
  }, []);

  const clearPendingInput = useCallback(() => {
    pendingInputRef.current.jiggle = false;
    pendingInputRef.current.decoy = false;
    pendingInputRef.current.swing = false;
    pendingInputRef.current.fire = false;
  }, []);

  const resetReplayState = useCallback(() => {
    replayBufferRef.current.resetBuffer();
    killcamSliceRef.current = [];
    killcamElapsedRef.current = 0;
    lastWarningBucketRef.current = 6;
  }, []);

  const toggleMute = useCallback(() => {
    synthRef.current?.unlock();
    setMuted((prev) => {
      const next = !prev;
      synthRef.current?.setMuted(next);
      saveMutePreference(next);
      return next;
    });
  }, []);

  const startMatch = useCallback(
    (modeOverride?: GameMode, blitzOverride?: boolean) => {
      synthRef.current?.unlock();
      lastInteractionTimeRef.current = performance.now();
      const targetMode = modeOverride ?? selectedModeRef.current;
      const targetBlitz = blitzOverride ?? blitzRef.current;
      const profile = resolveActiveProProfile();
      setActiveProfile(profile);
      setSelectedMode(targetMode);
      setCaptureNotice(null);
      setIsCaptureRun(false);
      captureSessionRef.current = null;
      attractDuoRef.current = null;
      attractRematchTimerRef.current = 0;
      matchSavedRef.current = false;

      const seed = Date.now() & 0x7fffffff;
      const fresh = createMatchState({
        mode: targetMode,
        blitz: targetBlitz,
        seed,
        proProfileTag: targetMode === '1P_PRO_AI' ? profile.tag : undefined,
      });

      proAiRef.current =
        targetMode === '1P_PRO_AI' ? createProAiController(profile, seed) : null;

      matchRef.current = fresh;
      effectsRef.current = createEffectsState();
      resetReplayState();
      clearPendingInput();
      syncUi();
    },
    [clearPendingInput, resetReplayState, syncUi],
  );

  const startAttractMatch = useCallback(() => {
    const profile = resolveActiveProProfile();
    const seed = Date.now() & 0x7fffffff;
    const fresh = createMatchState({
      mode: 'ATTRACT_BOT',
      blitz: false,
      seed,
      proProfileTag: profile.tag,
    });
    proAiRef.current = null;
    captureSessionRef.current = null;
    attractDuoRef.current = createAttractDuo(profile, seed);
    attractRematchTimerRef.current = 0;
    matchSavedRef.current = false;

    matchRef.current = fresh;
    effectsRef.current = createEffectsState();
    resetReplayState();
    clearPendingInput();
    syncUi();
  }, [clearPendingInput, resetReplayState, syncUi]);

  const startCaptureSession = useCallback(() => {
    synthRef.current?.unlock();
    const session = createProCaptureSession(captureTagInput, 3);
    captureSessionRef.current = session;
    matchSavedRef.current = false;
    setShowCaptureModal(false);
    setCaptureNotice(null);
    setIsCaptureRun(true);
    setSelectedMode('1P_PRO_AI');

    const seed = Date.now() & 0x7fffffff;
    const fresh = createMatchState({
      mode: '1P_PRO_AI',
      blitz: false,
      seed,
      proProfileTag: DEFAULT_PRO_PROFILE.tag,
    });
    proAiRef.current = createProAiController(DEFAULT_PRO_PROFILE, seed);

    matchRef.current = fresh;
    effectsRef.current = createEffectsState();
    resetReplayState();
    clearPendingInput();
    syncUi();
  }, [captureTagInput, clearPendingInput, resetReplayState, syncUi]);

  const handleResetProCurve = useCallback(() => {
    synthRef.current?.unlock();
    const updatedStats = saveLiveProProfile(null);
    setActiveProfile(DEFAULT_PRO_PROFILE);
    setCaptureNotice('RESET TO DEFAULT PRO CURVE');
    publishBoothMessage({
      type: 'STATS_UPDATED',
      stats: updatedStats,
      timestamp: Date.now(),
    });
  }, []);

  const advanceFromRoundEnd = useCallback(() => {
    const current = matchRef.current;
    if (current.phase !== 'ROUND_END' && current.phase !== 'KILLCAM') {
      return;
    }

    const captureSession = captureSessionRef.current;
    if (
      captureSession &&
      captureSession.completedRounds >= captureSession.targetRounds
    ) {
      const builtProfile = buildCapturedProProfile(
        captureSession.tag,
        captureSession.samples,
      );
      const savedStats = saveLiveProProfile(builtProfile);
      const savedProfile = savedStats.liveProProfile ?? builtProfile;

      publishBoothMessage({
        type: 'STATS_UPDATED',
        stats: savedStats,
        timestamp: Date.now(),
      });

      captureSessionRef.current = null;
      proAiRef.current = null;
      setIsCaptureRun(false);
      setActiveProfile(savedProfile);
      setSelectedMode('1P_PRO_AI');
      setCaptureNotice(
        `LIVE PRO GHOST SAVED — ${savedProfile.tag} (p50 ${Math.round(savedProfile.anchorReactionMs.p50)}ms)`,
      );

      matchRef.current = createInitialTitleMatch();
      effectsRef.current = createEffectsState();
      resetReplayState();
      clearPendingInput();
      syncUi();
      return;
    }

    const next = advanceMatchRound(current);
    matchRef.current = next;

    if (
      next.phase === 'MATCH_OVER' &&
      !matchSavedRef.current &&
      next.config.mode !== 'ATTRACT_BOT' &&
      !captureSessionRef.current
    ) {
      matchSavedRef.current = true;
      const isProMatch = next.config.mode === '1P_PRO_AI';
      const winnerPid = next.winnerPlayer ?? 'P1';
      const winnerSide: 'PRO' | 'CROWD' | null = isProMatch
        ? winnerPid === 'P1'
          ? 'CROWD'
          : 'PRO'
        : null;

      const p1Best = next.stats.P1.fastestReactionMs;
      const p2Best = next.stats.P2.fastestReactionMs;
      const fastestMs = isProMatch
        ? p1Best
        : next.stats[winnerPid].fastestReactionMs ??
          (p1Best !== null && p2Best !== null
            ? Math.min(p1Best, p2Best)
            : (p1Best ?? p2Best));

      const baitStreak = isProMatch
        ? next.stats.P1.maxBaitStreak
        : Math.max(next.stats.P1.maxBaitStreak, next.stats.P2.maxBaitStreak);

      const tag = isProMatch
        ? winnerPid === 'P1'
          ? 'CROWD CHALLENGER'
          : 'CROWD (VS PRO)'
        : winnerPid === 'P1'
          ? 'PLAYER 1'
          : 'PLAYER 2';

      const winnerLabel = isProMatch
        ? winnerPid === 'P1'
          ? 'CROWD CHALLENGER'
          : (next.config.proProfileTag ?? 'PRO AI')
        : winnerPid === 'P1'
          ? 'PLAYER 1'
          : 'PLAYER 2';

      const updatedStats = saveMatchResult({
        tag,
        fastestMs,
        baitStreak,
        winnerSide,
      });

      publishBoothMessage({
        type: 'MATCH_COMPLETE',
        winner: winnerLabel,
        reactionMs: fastestMs,
        baitStreak,
        vsPro: isProMatch,
        winnerSide,
        stats: updatedStats,
        timestamp: Date.now(),
      });
    }

    effectsRef.current = createEffectsState();
    resetReplayState();
    clearPendingInput();
    syncUi();
  }, [clearPendingInput, resetReplayState, syncUi]);

  const handleNextRound = useCallback(() => {
    synthRef.current?.unlock();
    advanceFromRoundEnd();
  }, [advanceFromRoundEnd]);

  const handleRematch = useCallback(() => {
    startMatch(
      matchRef.current.config.mode === '1P_PRO_AI' ? '1P_PRO_AI' : '2P_DUEL',
      matchRef.current.config.blitz,
    );
  }, [startMatch]);

  const handleReturnToTitle = useCallback(() => {
    synthRef.current?.unlock();
    lastInteractionTimeRef.current = performance.now();
    setActiveProfile(resolveActiveProProfile());
    proAiRef.current = null;
    attractDuoRef.current = null;
    attractRematchTimerRef.current = 0;
    captureSessionRef.current = null;
    matchSavedRef.current = false;
    setIsCaptureRun(false);
    matchRef.current = createInitialTitleMatch();
    effectsRef.current = createEffectsState();
    resetReplayState();
    clearPendingInput();
    syncUi();
  }, [clearPendingInput, resetReplayState, syncUi]);

  const triggerAction = useCallback((action: keyof InputFrame) => {
    synthRef.current?.unlock();
    lastInteractionTimeRef.current = performance.now();
    const match = matchRef.current;
    if (match.phase !== 'ACTIVE' || match.config.mode === 'ATTRACT_BOT') {
      return;
    }
    if (match.config.mode === '1P_PRO_AI') {
      const humanIsAnchor = match.p1Role === 'ANCHOR';
      if (action === 'fire' && !humanIsAnchor) {
        return;
      }
      if (action !== 'fire' && humanIsAnchor) {
        return;
      }
    }
    pendingInputRef.current[action] = true;
  }, []);

  // High-DPI ResizeObserver for Canvas
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) {
      return;
    }

    const updateCanvasSize = () => {
      const rect = container.getBoundingClientRect();
      const width = Math.max(320, Math.floor(rect.width));
      const height = Math.max(240, Math.floor(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvasSizeRef.current = { width, height, dpr };
    };

    updateCanvasSize();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(updateCanvasSize);
      observer.observe(container);
      return () => observer.disconnect();
    }

    window.addEventListener('resize', updateCanvasSize);
    return () => window.removeEventListener('resize', updateCanvasSize);
  }, []);

  // 2P Keyboard Controls + Attract Wakeup with e.repeat guard
  useEffect(() => {
    const isModifierOnlyKey = (key: string) =>
      key === 'Shift' ||
      key === 'Control' ||
      key === 'Alt' ||
      key === 'Meta' ||
      key === 'CapsLock' ||
      key === 'Tab';

    const onPointerDown = (e: PointerEvent) => {
      lastInteractionTimeRef.current = performance.now();
      if (matchRef.current.config.mode === 'ATTRACT_BOT') {
        e.preventDefault();
        e.stopPropagation();
        startMatch(selectedModeRef.current, blitzRef.current);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) {
        return;
      }

      lastInteractionTimeRef.current = performance.now();

      if (showCaptureModalRef.current) {
        if (e.key === 'Escape' || e.code === 'Escape') {
          e.preventDefault();
          setShowCaptureModal(false);
        }
        return;
      }

      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }

      if (matchRef.current.config.mode === 'ATTRACT_BOT') {
        if (!isModifierOnlyKey(e.key)) {
          e.preventDefault();
          startMatch(selectedModeRef.current, blitzRef.current);
        }
        return;
      }

      synthRef.current?.unlock();

      const phase = matchRef.current.phase;
      const code = e.code;

      if (
        phase === 'TITLE' &&
        e.ctrlKey &&
        e.shiftKey &&
        e.key.toLowerCase() === 'p'
      ) {
        e.preventDefault();
        setShowCaptureModal(true);
        return;
      }

      if (code === 'KeyM') {
        e.preventDefault();
        toggleMute();
        return;
      }

      if (phase === 'TITLE') {
        if (code === 'Digit1') {
          e.preventDefault();
          setSelectedMode('2P_DUEL');
          return;
        }
        if (code === 'Digit2') {
          e.preventDefault();
          setSelectedMode('1P_PRO_AI');
          return;
        }
        if (code === 'KeyB') {
          e.preventDefault();
          setBlitz((prev) => !prev);
          return;
        }
        if (code === 'Space' || code === 'Enter') {
          e.preventDefault();
          startMatch();
        }
        return;
      }

      if (phase === 'ROUND_END') {
        if (code === 'Space' || code === 'Enter' || code === 'KeyR') {
          e.preventDefault();
          handleNextRound();
        }
        return;
      }

      if (phase === 'MATCH_OVER') {
        if (code === 'Enter' || code === 'KeyR') {
          e.preventDefault();
          handleRematch();
        }
        return;
      }

      if (phase === 'SWAP_BANNER') {
        if (code === 'Space' || code === 'Enter') {
          e.preventDefault();
          matchRef.current.phase = 'ACTIVE';
          matchRef.current.phaseTimerMs = 0;
          effectsRef.current = createEffectsState();
          resetReplayState();
          clearPendingInput();
          syncUi();
        }
        return;
      }

      if (phase === 'ACTIVE') {
        const isSinglePlayer = matchRef.current.config.mode === '1P_PRO_AI';
        const p1Role = matchRef.current.p1Role;

        if (code === 'KeyA' || code === 'KeyJ') {
          if (!isSinglePlayer || p1Role === 'RUNNER') {
            pendingInputRef.current.jiggle = true;
          }
        } else if (code === 'KeyS' || code === 'KeyK') {
          if (!isSinglePlayer || p1Role === 'RUNNER') {
            pendingInputRef.current.decoy = true;
          }
        } else if (code === 'KeyD' || code === 'KeyL') {
          if (!isSinglePlayer || p1Role === 'RUNNER') {
            pendingInputRef.current.swing = true;
          }
        } else if (code === 'Space') {
          e.preventDefault();
          if (!isSinglePlayer || p1Role === 'ANCHOR') {
            pendingInputRef.current.fire = true;
          }
        }
      }
    };

    window.addEventListener('pointerdown', onPointerDown, { capture: true });
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, { capture: true });
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [
    clearPendingInput,
    handleNextRound,
    handleRematch,
    resetReplayState,
    startMatch,
    syncUi,
    toggleMute,
  ]);

  // Fixed-timestep rAF accumulator loop (zero per-frame React state updates)
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let accumulator = 0;

    const frame = (now: number) => {
      const dt = Math.min(Math.max(0, now - lastTime), 100);
      lastTime = now;
      accumulator += dt;

      const match = matchRef.current;
      const effects = effectsRef.current;

      stepEffects(effects, dt);

      const idleElapsedMs = performance.now() - lastInteractionTimeRef.current;
      if (
        match.config.mode !== 'ATTRACT_BOT' &&
        !captureSessionRef.current &&
        shouldTriggerAttract(match.phase, idleElapsedMs, showCaptureModalRef.current)
      ) {
        startAttractMatch();
      }

      const activeMatch = matchRef.current;

      if (activeMatch.phase === 'SWAP_BANNER') {
        activeMatch.phaseTimerMs = Math.max(0, activeMatch.phaseTimerMs - dt);
        if (activeMatch.phaseTimerMs <= 0) {
          activeMatch.phase = 'ACTIVE';
          activeMatch.phaseTimerMs = 0;
          effectsRef.current = createEffectsState();
          resetReplayState();
          clearPendingInput();
          syncUi();
        }
      } else if (activeMatch.phase === 'KILLCAM') {
        activeMatch.phaseTimerMs = Math.max(0, activeMatch.phaseTimerMs - dt);
        killcamElapsedRef.current = Math.min(
          KILLCAM_DURATION_MS,
          killcamElapsedRef.current + dt,
        );
        if (activeMatch.phaseTimerMs <= 0) {
          synthRef.current?.playRoundEnd(activeMatch.round.winnerRole === 'ANCHOR');
          advanceFromRoundEnd();
        }
      } else if (activeMatch.phase === 'ROUND_END') {
        activeMatch.phaseTimerMs = Math.max(0, activeMatch.phaseTimerMs - dt);
        if (activeMatch.phaseTimerMs <= 0) {
          advanceFromRoundEnd();
        }
      } else if (
        activeMatch.phase === 'MATCH_OVER' &&
        activeMatch.config.mode === 'ATTRACT_BOT'
      ) {
        attractRematchTimerRef.current += dt;
        if (attractRematchTimerRef.current >= 2000) {
          attractRematchTimerRef.current = 0;
          startAttractMatch();
        }
      }

      while (accumulator >= FIXED_DT_MS) {
        accumulator -= FIXED_DT_MS;

        const loopMatch = matchRef.current;
        if (loopMatch.phase === 'ACTIVE' && !loopMatch.round.finished) {
          const rawInput: InputFrame = {
            jiggle: pendingInputRef.current.jiggle,
            decoy: pendingInputRef.current.decoy,
            swing: pendingInputRef.current.swing,
            fire: pendingInputRef.current.fire,
          };
          pendingInputRef.current.jiggle = false;
          pendingInputRef.current.decoy = false;
          pendingInputRef.current.swing = false;
          pendingInputRef.current.fire = false;

          let input: InputFrame = rawInput;
          if (loopMatch.config.mode === 'ATTRACT_BOT' && attractDuoRef.current) {
            input = stepAttractInputs(attractDuoRef.current, loopMatch);
          } else if (loopMatch.config.mode === '1P_PRO_AI' && proAiRef.current) {
            const ai = proAiRef.current;
            if (loopMatch.p1Role === 'ANCHOR') {
              const aiRunner = ai.decideRunner(loopMatch.round, loopMatch.roundNumber);
              input = {
                jiggle: aiRunner.jiggle,
                decoy: aiRunner.decoy,
                swing: aiRunner.swing,
                fire: rawInput.fire,
              };
            } else {
              const aiFire = ai.decideAnchor(loopMatch.round);
              input = {
                jiggle: rawInput.jiggle,
                decoy: rawInput.decoy,
                swing: rawInput.swing,
                fire: aiFire,
              };
            }
          }

          const prevRound = loopMatch.round;
          const nextRound = stepRound(prevRound, input, FIXED_DT_MS);
          loopMatch.round = nextRound;

          const activeCapture = captureSessionRef.current;
          if (activeCapture && loopMatch.p1Role === 'RUNNER') {
            if (
              prevRound.runnerAction !== 'JIGGLE_BAIT' &&
              nextRound.runnerAction === 'JIGGLE_BAIT'
            ) {
              recordRoundAction(activeCapture, 'jiggle', prevRound.timeRemainingMs);
            }
            if (!prevRound.decoyActive && nextRound.decoyActive) {
              recordRoundAction(activeCapture, 'decoy', prevRound.timeRemainingMs);
            }
            if (
              prevRound.runnerAction !== 'FULL_SWING' &&
              nextRound.runnerAction === 'FULL_SWING'
            ) {
              recordRoundAction(activeCapture, 'swing', prevRound.timeRemainingMs);
            }
          }

          if (
            prevRound.runnerAction !== 'JIGGLE_BAIT' &&
            nextRound.runnerAction === 'JIGGLE_BAIT'
          ) {
            synthRef.current?.playJiggle();
          }

          if (!prevRound.decoyActive && nextRound.decoyActive) {
            synthRef.current?.playHoloDecoy();
          }

          const shotFired = nextRound.finished && isShotOutcome(nextRound.outcome);
          replayBufferRef.current.pushFrame({
            tick: nextRound.tick,
            timeRemainingMs: nextRound.timeRemainingMs,
            runnerX: nextRound.runnerX,
            runnerAction: nextRound.runnerAction,
            actionElapsedMs: nextRound.actionElapsedMs,
            decoyActive: nextRound.decoyActive,
            decoyX: nextRound.decoyX,
            scrambleAlpha: Math.max(
              0,
              Math.min(1, nextRound.scrambleRemainingMs / SCRAMBLE_DURATION_MS),
            ),
            shotFired,
            shotOutcome: shotFired ? (nextRound.outcome as ShotOutcome) : null,
            missDistancePx: nextRound.missDistancePx,
            reactionMs: nextRound.reactionMs,
          });

          if (prevRound.anchorAmmo > 0 && nextRound.anchorAmmo === 0) {
            const isHit = nextRound.outcome === 'HIT';
            triggerShotEffects(effects, isHit, SIGHTLINE_X);
            synthRef.current?.playRailShot(isHit);
            synthRef.current?.playSlowMoEnter();
          } else if (
            !nextRound.finished &&
            nextRound.timeRemainingMs > 0 &&
            nextRound.timeRemainingMs <= 2500
          ) {
            const bucket = Math.ceil(nextRound.timeRemainingMs / 500);
            if (bucket < lastWarningBucketRef.current) {
              lastWarningBucketRef.current = bucket;
              synthRef.current?.playTickWarning();
            }
          }

          if (nextRound.finished) {
            if (captureSessionRef.current) {
              recordRoundResult(
                captureSessionRef.current,
                loopMatch.p1Role,
                nextRound,
              );
            }
            if (shotFired) {
              killcamSliceRef.current = replayBufferRef.current.extractKillcamSlice(
                KILLCAM_PRE_FRAMES,
                KILLCAM_POST_FRAMES,
              );
              killcamElapsedRef.current = 0;
              loopMatch.phase = 'KILLCAM';
              loopMatch.phaseTimerMs = KILLCAM_DURATION_MS;
            } else {
              loopMatch.phase = 'ROUND_END';
              loopMatch.phaseTimerMs = ROUND_END_FLASH_MS;
              synthRef.current?.playRoundEnd(nextRound.winnerRole === 'ANCHOR');
            }
            syncUi();
          }
        }
      }

      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const drawMatch = matchRef.current;
          const { width, height, dpr } = canvasSizeRef.current;
          let killcamFrame: ReplayFrame | null = null;
          let killcamProgress = 0;

          if (drawMatch.phase === 'KILLCAM') {
            const slice = killcamSliceRef.current;
            const elapsed = killcamElapsedRef.current;
            killcamProgress = Math.max(0, Math.min(1, elapsed / KILLCAM_DURATION_MS));

            if (slice.length > 0) {
              // Step at 0.15x speed across the first 950ms into the shot frame, then hold frozen shot frame
              const playbackWindowMs = KILLCAM_DURATION_MS * 0.64;
              const approachFrames = Math.max(
                0,
                Math.round((playbackWindowMs * KILLCAM_SPEED) / FIXED_DT_MS),
              );
              const lastIdx = slice.length - 1;
              const startIdx = Math.max(0, lastIdx - Math.min(lastIdx, approachFrames));
              const t = Math.max(0, Math.min(1, elapsed / playbackWindowMs));
              const frameIndex = Math.min(
                lastIdx,
                startIdx + Math.floor(t * (lastIdx - startIdx)),
              );
              killcamFrame = slice[frameIndex];
            }
          }

          renderArena(
            ctx,
            width,
            height,
            dpr,
            drawMatch,
            effects,
            killcamFrame,
            killcamProgress,
          );
        }
      }

      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, [
    advanceFromRoundEnd,
    clearPendingInput,
    resetReplayState,
    startAttractMatch,
    syncUi,
  ]);

  const anchorPlayer: PlayerId = ui.p1Role === 'ANCHOR' ? 'P1' : 'P2';
  const runnerPlayer: PlayerId = ui.p1Role === 'RUNNER' ? 'P1' : 'P2';
  const roundWinnerPlayer: PlayerId | null =
    ui.roundWinnerRole === 'ANCHOR'
      ? anchorPlayer
      : ui.roundWinnerRole === 'RUNNER'
        ? runnerPlayer
        : null;

  const outcomeInfo = getOutcomeCopy(
    ui.roundOutcome,
    ui.reactionMs,
    ui.missDistancePx,
  );

  const isSinglePlayer = ui.mode === '1P_PRO_AI';
  const isAttractMode = ui.mode === 'ATTRACT_BOT';
  const p1Display = isSinglePlayer ? 'YOU' : isAttractMode ? 'BOT 1' : 'P1';
  const p2Display = isSinglePlayer ? 'PRO AI' : isAttractMode ? 'BOT 2' : 'P2';
  const runnerTouchLocked = isAttractMode || (isSinglePlayer && ui.p1Role !== 'RUNNER');
  const anchorTouchLocked = isAttractMode || (isSinglePlayer && ui.p1Role !== 'ANCHOR');
  const p1BestMs = ui.stats.P1.fastestReactionMs;
  const p2BestMs = ui.stats.P2.fastestReactionMs;
  const proBenchmarkMs = Math.round(activeProfile.anchorReactionMs.p50);
  const showBlitzBadge = (ui.phase === 'TITLE' && blitz) || (ui.phase !== 'TITLE' && ui.blitz);

  const scorecardWinnerLabel = isSinglePlayer
    ? ui.winnerPlayer === 'P1'
      ? 'YOU'
      : 'PRO_AI'
    : (ui.winnerPlayer ?? 'P1');
  const scorecardScoreText = `${ui.stats.P1.roundsWon}-${ui.stats.P2.roundsWon}`;
  const scorecardBestMs = isSinglePlayer
    ? p1BestMs
    : p1BestMs !== null && p2BestMs !== null
      ? Math.min(p1BestMs, p2BestMs)
      : (p1BestMs ?? p2BestMs);
  const scorecardTotalBaits = ui.stats.P1.baitsLanded + ui.stats.P2.baitsLanded;
  const qrPayload = `SHUTTERBLINK|${scorecardWinnerLabel}|${scorecardScoreText}|BEST:${scorecardBestMs ?? '--'}ms|BAITS:${scorecardTotalBaits}`;

  useEffect(() => {
    if (ui.phase === 'MATCH_OVER' && !isAttractMode && qrCanvasRef.current) {
      renderScorecardQr(qrCanvasRef.current, qrPayload);
    }
  }, [isAttractMode, qrPayload, ui.phase]);

  return (
    <div className="h-screen w-screen overflow-hidden bg-[#070B14] text-slate-100 flex flex-col select-none">
      {/* Compact Top Bar */}
      <header className="flex items-center justify-between border-b border-cyan-500/20 px-4 py-2 shrink-0 gap-2">
        <div className="flex items-center gap-2.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#00AEEF] shadow-[0_0_10px_#00AEEF]" />
          <h1 className="text-lg sm:text-xl font-black tracking-[0.22em] text-white">
            SHUTTERBLINK
          </h1>
          <span className="hidden xl:inline-block rounded border border-cyan-500/30 bg-cyan-950/40 px-2 py-0.5 text-[10px] font-mono uppercase tracking-widest text-cyan-300">
            {isCaptureRun
              ? 'Live Pro Capture'
              : isAttractMode
                ? 'Attract Demo'
                : isSinglePlayer
                  ? '1P vs Pro AI'
                  : '2P Duel'}
          </span>
          {isCaptureRun && ui.phase !== 'TITLE' && (
            <span className="rounded border border-fuchsia-400/60 bg-fuchsia-950/60 px-2.5 py-0.5 text-[11px] font-mono font-bold tracking-wider text-fuchsia-200">
              LIVE PRO CAPTURE: ROUND {Math.min(3, ui.roundNumber)}/3
            </span>
          )}
          {showBlitzBadge && (
            <span className="rounded border border-amber-400/65 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-mono font-black tracking-wider text-amber-300">
              BLITZ QUEUE: ON
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 sm:gap-3 text-xs font-mono">
          {isSinglePlayer && ui.phase !== 'TITLE' && (
            <div className="hidden md:flex items-center gap-1.5 rounded-lg border border-sky-500/35 bg-sky-950/40 px-2.5 py-1 text-[11px] text-sky-200">
              <span>
                YOUR BEST:{' '}
                <strong className="text-[#00F0FF]">
                  {p1BestMs !== null ? `${p1BestMs}ms` : '--'}
                </strong>
              </span>
              <span className="text-slate-600">|</span>
              <span>
                PRO BENCHMARK:{' '}
                <strong className="text-amber-300">{proBenchmarkMs}ms</strong>
              </span>
            </div>
          )}

          <div className="flex items-center gap-2 rounded-lg border border-cyan-500/30 bg-[#0A1120] px-2.5 py-1">
            <span className="text-slate-300">
              {p1Display}{' '}
              <strong className="text-[#00AEEF]">{ui.stats.P1.roundsWon}</strong>
            </span>
            <span className="text-slate-500">-</span>
            <span className="text-slate-300">
              <strong className="text-[#00F0FF]">{ui.stats.P2.roundsWon}</strong>{' '}
              {p2Display}
            </span>
            <span className="hidden md:inline-block text-slate-600">|</span>
            <span className="hidden md:inline-block text-slate-400">
              ROUND {ui.roundNumber} · FIRST TO {ui.winTarget}
            </span>
          </div>
          {ui.isMatchPoint && (
            <span className="hidden sm:inline-block rounded border border-amber-400/60 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold tracking-wider text-amber-300">
              MATCH POINT
            </span>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              toggleMute();
            }}
            className={`cursor-pointer rounded border px-2.5 py-1 text-[11px] font-mono font-bold tracking-wider transition ${
              muted
                ? 'border-rose-500/50 bg-rose-950/50 text-rose-300 hover:bg-rose-900/60'
                : 'border-cyan-500/40 bg-cyan-950/50 text-cyan-200 hover:bg-cyan-900/60'
            }`}
          >
            {muted ? '[M] MUTED' : '[M] SOUND ON'}
          </button>
        </div>
      </header>

      {/* Main Tactical Canvas Stage */}
      <main className="relative flex-1 min-h-0 w-full" ref={containerRef}>
        <canvas
          ref={canvasRef}
          className="block h-full w-full"
          aria-label="SHUTTERBLINK tactical duel arena"
        />

        {/* Title Overlay */}
        {ui.phase === 'TITLE' && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#070B14]/82 backdrop-blur-sm px-4">
            <div className="w-full max-w-2xl rounded-2xl border border-cyan-500/40 bg-[#0A1120]/95 p-5 sm:p-7 text-center shadow-[0_0_60px_rgba(0,174,239,0.2)]">
              <p className="text-xs font-mono uppercase tracking-[0.28em] text-[#00AEEF] mb-1.5">
                One Bullet · Zero Second Chances
              </p>
              <h2 className="text-3xl sm:text-5xl font-black tracking-[0.14em] text-white mb-2.5">
                SHUTTERBLINK
              </h2>
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed mb-4 max-w-lg mx-auto">
                Anchor holds the Shutter Gap with a single Rail-Beam charge. Runner
                bluffs with Jiggle Bait and Holo-Decoy, then sprints on Full Swing.
              </p>

              {captureNotice && (
                <div className="mb-4 rounded-xl border border-emerald-400/55 bg-emerald-950/50 px-4 py-2 text-xs font-mono font-bold tracking-wider text-emerald-200">
                  {captureNotice}
                </div>
              )}

              {/* Mode Selector */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4 text-left">
                <button
                  type="button"
                  onClick={() => setSelectedMode('2P_DUEL')}
                  className={`cursor-pointer rounded-xl border p-3.5 transition ${
                    selectedMode === '2P_DUEL'
                      ? 'border-[#00F0FF] bg-cyan-950/45 shadow-[0_0_20px_rgba(0,240,255,0.18)]'
                      : 'border-slate-700/80 bg-slate-900/60 hover:border-slate-500'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-mono text-xs font-black tracking-wider text-[#00F0FF]">
                      [1] 2P DUEL (BOOTH)
                    </span>
                    {selectedMode === '2P_DUEL' && (
                      <span className="rounded bg-[#00F0FF]/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#00F0FF]">
                        SELECTED
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-300">
                    Head-to-head local duel on one keyboard or touch booth.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setSelectedMode('1P_PRO_AI')}
                  className={`cursor-pointer rounded-xl border p-3.5 transition ${
                    selectedMode === '1P_PRO_AI'
                      ? 'border-[#00AEEF] bg-sky-950/45 shadow-[0_0_20px_rgba(0,174,239,0.22)]'
                      : 'border-slate-700/80 bg-slate-900/60 hover:border-slate-500'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1 gap-1.5">
                    <span className="font-mono text-xs font-black tracking-wider text-[#00AEEF]">
                      [2] 1P VS PRO AI
                    </span>
                    <div className="flex items-center gap-1">
                      {activeProfile.isLiveCapture && (
                        <span className="rounded bg-fuchsia-500/20 border border-fuchsia-400/50 px-1.5 py-0.5 font-mono text-[9px] font-bold text-fuchsia-200">
                          LIVE PRO GHOST
                        </span>
                      )}
                      {selectedMode === '1P_PRO_AI' && (
                        <span className="rounded bg-[#00AEEF]/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#00AEEF]">
                          SELECTED
                        </span>
                      )}
                    </div>
                  </div>
                  <p className="text-xs text-slate-300">
                    Profile: <strong className="text-amber-300">{activeProfile.tag}</strong> (p50{' '}
                    {Math.round(activeProfile.anchorReactionMs.p50)}ms)
                  </p>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3 text-left text-xs font-mono mb-4">
                <div className="rounded-lg border border-sky-500/30 bg-slate-900/70 p-2.5">
                  <div className="text-[#00AEEF] font-bold mb-0.5">ANCHOR</div>
                  <div className="text-slate-300">[SPACE] Fire 1 Rail-Beam</div>
                </div>
                <div className="rounded-lg border border-cyan-400/30 bg-slate-900/70 p-2.5">
                  <div className="text-[#00F0FF] font-bold mb-0.5">RUNNER</div>
                  <div className="text-slate-300">[A/J] Jiggle · [S/K] Holo · [D/L] Swing</div>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setBlitz((prev) => !prev)}
                  className={`w-full sm:w-auto cursor-pointer rounded-xl border px-5 py-3 text-xs sm:text-sm font-mono font-black tracking-wider transition ${
                    blitz
                      ? 'border-amber-400 bg-amber-500/20 text-amber-200 shadow-[0_0_18px_rgba(255,184,0,0.25)]'
                      : 'border-slate-600 bg-slate-900/80 text-slate-300 hover:border-slate-400'
                  }`}
                >
                  {blitz ? '[B] BLITZ QUEUE: ON (Bo3 · 6.0s)' : '[B] BLITZ QUEUE: OFF (Bo5 · 8.0s)'}
                </button>
                <button
                  type="button"
                  onClick={() => startMatch()}
                  className="w-full sm:w-auto cursor-pointer rounded-xl bg-[#00AEEF] hover:bg-[#33C4FF] active:scale-[0.99] px-8 py-3 text-sm sm:text-base font-black tracking-[0.15em] text-[#040812] shadow-[0_0_24px_rgba(0,174,239,0.45)] transition"
                >
                  {selectedMode === '1P_PRO_AI' ? 'PLAY 1P VS PRO AI' : 'PLAY 2P DUEL'}
                </button>
              </div>
              <p className="mt-2.5 text-xs font-mono text-slate-400">
                [1]/[2] Mode · [B] Blitz · [SPACE]/[ENTER] Start · [Ctrl+Shift+P] Live Pro Capture
              </p>
            </div>
          </div>
        )}

        {/* Attract Bot Overlay */}
        {isAttractMode && (
          <div className="pointer-events-none absolute inset-x-0 bottom-14 z-30 flex flex-col items-center gap-2 px-4">
            <span className="rounded-full border border-cyan-400/50 bg-[#0A1120]/90 px-3.5 py-1 text-[11px] font-mono font-bold uppercase tracking-[0.25em] text-cyan-300">
              ATTRACT DEMO
            </span>
            <div className="rounded-xl border border-[#00F0FF]/70 bg-[#070B14]/90 px-6 py-2.5 text-center shadow-[0_0_30px_rgba(0,240,255,0.28)] animate-pulse">
              <span className="text-base sm:text-xl font-black tracking-[0.2em] text-white">
                PRESS ANY KEY TO PLAY
              </span>
            </div>
          </div>
        )}

        {/* Live Pro Capture Modal (Ctrl+Shift+P) */}
        {showCaptureModal && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Live Pro Capture Mode"
            className="absolute inset-0 z-30 flex items-center justify-center bg-[#070B14]/88 backdrop-blur-sm px-4"
          >
            <div className="w-full max-w-md rounded-2xl border border-fuchsia-400/55 bg-[#0A1120] p-6 shadow-[0_0_55px_rgba(232,121,249,0.24)]">
              <div className="flex items-center justify-between mb-2">
                <span className="rounded border border-fuchsia-400/50 bg-fuchsia-950/60 px-2.5 py-0.5 text-[10px] font-mono font-bold uppercase tracking-widest text-fuchsia-200">
                  BOOTH HOST
                </span>
                <button
                  type="button"
                  onClick={() => setShowCaptureModal(false)}
                  className="cursor-pointer rounded border border-slate-700 px-2 py-0.5 text-[11px] font-mono text-slate-300 hover:bg-slate-800"
                >
                  ESC
                </button>
              </div>
              <h2 className="text-xl sm:text-2xl font-black tracking-wide text-white mb-2">
                LIVE PRO CAPTURE MODE
              </h2>
              <p className="text-xs text-slate-300 leading-relaxed mb-4">
                Record a visiting pro playing 3 rounds against the default Pro AI to
                calibrate a custom Live Pro Ghost reaction and pacing curve.
              </p>

              <label
                htmlFor="pro-capture-tag"
                className="block text-[11px] font-mono uppercase tracking-wider text-slate-300 mb-1.5"
              >
                Pro Display Tag
              </label>
              <input
                id="pro-capture-tag"
                type="text"
                maxLength={24}
                value={captureTagInput}
                onChange={(e) => setCaptureTagInput(e.target.value)}
                placeholder="C9 GUEST PRO"
                className="w-full rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-sm font-mono text-white placeholder-slate-500 focus:border-fuchsia-400 focus:outline-none mb-4"
              />

              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={startCaptureSession}
                  className="w-full cursor-pointer rounded-xl bg-fuchsia-400 hover:bg-fuchsia-300 active:scale-[0.99] px-5 py-2.5 text-sm font-black tracking-wider text-[#070B14] transition"
                >
                  START 3-ROUND CAPTURE
                </button>
                <button
                  type="button"
                  onClick={handleResetProCurve}
                  className="w-full cursor-pointer rounded-xl border border-slate-600 bg-slate-900 hover:bg-slate-800 px-5 py-2 text-xs font-mono font-bold tracking-wider text-slate-200 transition"
                >
                  RESET TO DEFAULT PRO CURVE
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Role Swap Banner */}
        {ui.phase === 'SWAP_BANNER' && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#070B14]/75 backdrop-blur-[2px] px-4">
            <div className="w-full max-w-xl rounded-2xl border border-[#00AEEF]/65 bg-[#0A1120]/95 px-6 sm:px-8 py-6 text-center shadow-[0_0_50px_rgba(0,174,239,0.3)]">
              {ui.isMatchPoint ? (
                <div className="inline-block rounded-full border border-amber-400/70 bg-amber-500/15 px-4 py-1 text-xs font-mono font-bold uppercase tracking-[0.22em] text-amber-300 mb-2">
                  MATCH POINT — {ui.blitz ? '6.0s' : '6.5s'} CLOCK
                </div>
              ) : (
                <p className="text-xs font-mono uppercase tracking-[0.26em] text-[#00AEEF] mb-1">
                  ROUND {ui.roundNumber} · {p1Display} {ui.stats.P1.roundsWon} -{' '}
                  {ui.stats.P2.roundsWon} {p2Display}
                </p>
              )}
              <h2 className="text-3xl sm:text-4xl font-black tracking-wider text-white mb-4">
                SWAP ROLES
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs sm:text-sm font-mono">
                <div
                  className={`rounded-xl border px-4 py-3 ${
                    ui.p1Role === 'ANCHOR'
                      ? 'border-sky-500/50 bg-sky-950/50 text-sky-100'
                      : 'border-cyan-400/50 bg-cyan-950/50 text-cyan-100'
                  }`}
                >
                  <div className="text-[11px] uppercase tracking-widest opacity-80 mb-0.5">
                    {isSinglePlayer ? 'YOU (P1)' : 'PLAYER 1'}
                  </div>
                  <div className="text-base font-black">
                    {isSinglePlayer ? 'YOU' : 'P1'} -&gt; {ui.p1Role}{' '}
                    <span className="text-xs font-bold opacity-90">
                      {ui.p1Role === 'ANCHOR' ? '[SPACE]' : '[A/S/D]'}
                    </span>
                  </div>
                </div>
                <div
                  className={`rounded-xl border px-4 py-3 ${
                    ui.p2Role === 'ANCHOR'
                      ? 'border-sky-500/50 bg-sky-950/50 text-sky-100'
                      : 'border-cyan-400/50 bg-cyan-950/50 text-cyan-100'
                  }`}
                >
                  <div className="text-[11px] uppercase tracking-widest opacity-80 mb-0.5">
                    {isSinglePlayer ? 'PRO AI (P2)' : 'PLAYER 2'}
                  </div>
                  <div className="text-base font-black">
                    {isSinglePlayer ? 'PRO AI' : 'P2'} -&gt; {ui.p2Role}{' '}
                    <span className="text-xs font-bold opacity-90">
                      {isSinglePlayer
                        ? '[BOT]'
                        : ui.p2Role === 'ANCHOR'
                          ? '[SPACE]'
                          : '[J/K/L]'}
                    </span>
                  </div>
                </div>
              </div>
              <p className="mt-3 text-[11px] font-mono text-slate-400">
                Starting next round automatically · [SPACE] to skip
              </p>
            </div>
          </div>
        )}

        {/* Round-End Flash Overlay (CROSSED / TIMEOUT) */}
        {ui.phase === 'ROUND_END' && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#070B14]/65 px-4">
            <div className="w-full max-w-md rounded-2xl border border-cyan-500/40 bg-[#0A1120]/95 p-6 text-center shadow-[0_0_45px_rgba(0,174,239,0.22)]">
              <div className="inline-block rounded-full border border-slate-700 bg-slate-900 px-3 py-1 text-[11px] font-mono uppercase tracking-widest text-slate-300 mb-2">
                {ui.roundOutcome ?? 'FINISHED'}
              </div>
              <h2 className={`text-2xl sm:text-3xl font-black tracking-tight mb-1 ${outcomeInfo.accent}`}>
                {outcomeInfo.title}
              </h2>
              <p className="text-sm font-mono text-slate-200 mb-3">
                {outcomeInfo.detail}
              </p>
              {roundWinnerPlayer && ui.roundWinnerRole && (
                <p className="text-xs font-mono uppercase tracking-widest text-slate-400 mb-5">
                  {roundWinnerPlayer === 'P1' ? p1Display : p2Display} ({ui.roundWinnerRole}) TAKES ROUND {ui.roundNumber}
                </p>
              )}

              <button
                type="button"
                onClick={handleNextRound}
                className="w-full cursor-pointer rounded-xl bg-[#00AEEF] hover:bg-[#33C4FF] active:scale-[0.99] px-6 py-3 text-sm font-black tracking-[0.14em] text-[#040812] shadow-[0_0_20px_rgba(0,174,239,0.38)] transition"
              >
                NEXT ROUND [SPACE / ENTER]
              </button>
            </div>
          </div>
        )}

        {/* Match-Over Overlay */}
        {ui.phase === 'MATCH_OVER' && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#070B14]/82 backdrop-blur-sm px-4 py-3">
            <div className="w-full max-w-xl max-h-full overflow-y-auto rounded-2xl border border-[#00F0FF]/55 bg-[#0A1120]/95 p-5 text-center shadow-[0_0_55px_rgba(0,240,255,0.28)]">
              <div className="inline-block rounded-full border border-[#00F0FF]/40 bg-cyan-950/50 px-3.5 py-1 text-xs font-mono font-bold uppercase tracking-[0.24em] text-[#00F0FF] mb-1.5">
                {isSinglePlayer
                  ? ui.winnerPlayer === 'P1'
                    ? 'YOU WIN'
                    : 'PRO AI WINS'
                  : ui.winnerPlayer === 'P1'
                    ? 'PLAYER 1 WINS'
                    : 'PLAYER 2 WINS'}
              </div>
              <h2 className="text-2xl sm:text-3xl font-black text-white mb-0.5">
                FINAL SCORE: {ui.stats.P1.roundsWon} - {ui.stats.P2.roundsWon}
              </h2>
              <p className="text-xs font-mono text-slate-400 mb-3">
                First to {ui.winTarget} · {ui.roundNumber} Rounds Played
              </p>

              {isSinglePlayer && (
                <div className="mb-3 rounded-lg border border-sky-500/35 bg-sky-950/35 px-3 py-1.5 text-xs font-mono text-sky-200">
                  YOUR BEST:{' '}
                  <strong className="text-[#00F0FF]">
                    {p1BestMs !== null ? `${p1BestMs}ms` : '--'}
                  </strong>{' '}
                  | PRO BENCHMARK:{' '}
                  <strong className="text-amber-300">{proBenchmarkMs}ms</strong>
                </div>
              )}

              {/* Per-Player Stat Breakdown */}
              <div className="grid grid-cols-2 gap-3 text-left text-xs font-mono mb-3.5">
                {(['P1', 'P2'] as const).map((pid) => {
                  const s = ui.stats[pid];
                  const isWinner = ui.winnerPlayer === pid;
                  const titleLabel = isSinglePlayer
                    ? pid === 'P1'
                      ? 'YOU (P1)'
                      : 'PRO AI (P2)'
                    : pid === 'P1'
                      ? 'PLAYER 1'
                      : 'PLAYER 2';
                  return (
                    <div
                      key={pid}
                      className={`rounded-xl border p-3.5 ${
                        isWinner
                          ? 'border-[#00F0FF]/55 bg-cyan-950/35'
                          : 'border-slate-700/70 bg-slate-900/60'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <span className="font-black text-sm text-white">
                          {titleLabel}
                        </span>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${
                            isWinner
                              ? 'bg-[#00F0FF]/20 text-[#00F0FF]'
                              : 'bg-slate-800 text-slate-400'
                          }`}
                        >
                          {s.roundsWon} W
                        </span>
                      </div>
                      <div className="space-y-1 text-slate-300">
                        <div className="flex justify-between">
                          <span className="text-slate-400">Fastest Shot</span>
                          <span className="text-white font-bold">
                            {s.fastestReactionMs !== null ? `${s.fastestReactionMs}ms` : '—'}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-400">Clean Hits</span>
                          <span className="text-[#00AEEF] font-bold">{s.cleanHits}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-400">Baits Landed</span>
                          <span className="text-[#FFB800] font-bold">{s.baitsLanded}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-400">Max Bait Streak</span>
                          <span className="text-[#E879F9] font-bold">{s.maxBaitStreak}</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {!isAttractMode && (
                <div className="mb-4 flex items-center gap-3.5 rounded-xl border border-cyan-500/35 bg-slate-900/75 p-3 text-left">
                  <canvas
                    ref={qrCanvasRef}
                    width={120}
                    height={120}
                    aria-label="Offline souvenir QR scorecard"
                    className="h-[92px] w-[92px] sm:h-[104px] sm:w-[104px] rounded-lg bg-white shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-[11px] font-mono font-black uppercase tracking-[0.2em] text-[#00AEEF] mb-1">
                      OFFLINE SOUVENIR SCORECARD
                    </div>
                    <p className="text-xs text-slate-300 mb-1.5">
                      Scan with any camera offline to save your match card.
                    </p>
                    <code className="block truncate rounded bg-slate-950/90 border border-slate-800 px-2 py-1 text-[11px] font-mono text-cyan-200">
                      {qrPayload}
                    </code>
                  </div>
                </div>
              )}

              <div className="flex flex-col sm:flex-row gap-3">
                <button
                  type="button"
                  onClick={handleRematch}
                  className="flex-1 cursor-pointer rounded-xl bg-[#00F0FF] hover:bg-[#67F7FF] active:scale-[0.99] px-6 py-3 text-sm font-black tracking-[0.14em] text-[#040812] shadow-[0_0_20px_rgba(0,240,255,0.4)] transition"
                >
                  REMATCH [R / ENTER]
                </button>
                <button
                  type="button"
                  onClick={handleReturnToTitle}
                  className="cursor-pointer rounded-xl border border-slate-600 bg-slate-900 hover:bg-slate-800 px-6 py-3 text-sm font-bold tracking-[0.12em] text-slate-200 transition"
                >
                  TITLE
                </button>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Responsive Booth Touch Controls Bar */}
      <section
        aria-label="Touch duel controls"
        className="border-t border-cyan-500/20 bg-[#090F1D] px-3 sm:px-6 py-2 shrink-0"
      >
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 sm:gap-4">
          {/* Runner Touch Pads */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 flex-1">
            <span className="hidden md:inline-block text-[10px] font-mono uppercase tracking-wider text-cyan-300/80 mr-1">
              {runnerPlayer === 'P1' ? p1Display : p2Display} RUNNER
            </span>
            <button
              type="button"
              disabled={runnerTouchLocked}
              onPointerDown={(e) => {
                e.preventDefault();
                triggerAction('jiggle');
              }}
              className={`flex-1 sm:flex-initial rounded-lg border px-3 sm:px-4 py-2.5 text-xs sm:text-sm font-black tracking-wider touch-manipulation ${
                runnerTouchLocked
                  ? 'cursor-not-allowed border-slate-700/60 bg-slate-900/40 text-slate-500 opacity-45'
                  : 'cursor-pointer border-amber-400/50 bg-amber-500/15 hover:bg-amber-500/25 active:bg-amber-500/40 text-amber-300'
              }`}
            >
              JIGGLE <span className="opacity-70 font-mono text-[10px]">[A]</span>
            </button>
            <button
              type="button"
              disabled={runnerTouchLocked}
              onPointerDown={(e) => {
                e.preventDefault();
                triggerAction('decoy');
              }}
              className={`flex-1 sm:flex-initial rounded-lg border px-3 sm:px-4 py-2.5 text-xs sm:text-sm font-black tracking-wider touch-manipulation ${
                runnerTouchLocked
                  ? 'cursor-not-allowed border-slate-700/60 bg-slate-900/40 text-slate-500 opacity-45'
                  : 'cursor-pointer border-fuchsia-400/50 bg-fuchsia-500/15 hover:bg-fuchsia-500/25 active:bg-fuchsia-500/40 text-fuchsia-300'
              }`}
            >
              HOLO <span className="opacity-70 font-mono text-[10px]">[S]</span>
            </button>
            <button
              type="button"
              disabled={runnerTouchLocked}
              onPointerDown={(e) => {
                e.preventDefault();
                triggerAction('swing');
              }}
              className={`flex-1 sm:flex-initial rounded-lg border px-3 sm:px-4 py-2.5 text-xs sm:text-sm font-black tracking-wider touch-manipulation ${
                runnerTouchLocked
                  ? 'cursor-not-allowed border-slate-700/60 bg-slate-900/40 text-slate-500 opacity-45'
                  : 'cursor-pointer border-cyan-400/50 bg-cyan-500/15 hover:bg-cyan-500/25 active:bg-cyan-500/40 text-cyan-200'
              }`}
            >
              SWING <span className="opacity-70 font-mono text-[10px]">[D]</span>
            </button>
          </div>

          {/* Anchor Fire Pad */}
          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden md:inline-block text-[10px] font-mono uppercase tracking-wider text-sky-300/80">
              {anchorPlayer === 'P1' ? p1Display : p2Display} ANCHOR
            </span>
            <button
              type="button"
              disabled={anchorTouchLocked}
              onPointerDown={(e) => {
                e.preventDefault();
                triggerAction('fire');
              }}
              className={`rounded-lg border px-5 sm:px-8 py-2.5 text-xs sm:text-sm font-black tracking-widest touch-manipulation ${
                anchorTouchLocked
                  ? 'cursor-not-allowed border-slate-700/60 bg-slate-900/40 text-slate-500 opacity-45'
                  : 'cursor-pointer border-[#00AEEF]/70 bg-[#00AEEF]/25 hover:bg-[#00AEEF]/35 active:bg-[#00AEEF]/55 text-white shadow-[0_0_16px_rgba(0,174,239,0.28)]'
              }`}
            >
              FIRE <span className="opacity-75 font-mono text-[10px]">[SPACE]</span>
            </button>
          </div>
        </div>
      </section>

      {/* Required Clean-Room Footer Disclaimer */}
      <footer className="border-t border-slate-800/80 bg-[#060911] px-4 py-1.5 text-center text-[11px] text-slate-400 shrink-0">
        SHUTTERBLINK is an independent fan/hackathon project and is not endorsed by Riot Games.
      </footer>
    </div>
  );
}
