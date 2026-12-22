export type Role = 'ANCHOR' | 'RUNNER';
export type PlayerId = 'P1' | 'P2';
export type GameMode = '2P_DUEL' | '1P_PRO_AI' | 'ATTRACT_BOT';
export type RunnerAction = 'IDLE' | 'JIGGLE_BAIT' | 'FULL_SWING';
export type ShotOutcome = 'HIT' | 'BAITED_JIGGLE' | 'BAITED_DECOY' | 'WHIFF_EMPTY';
export type RoundOutcome = ShotOutcome | 'TIMEOUT' | 'CROSSED';
export type MatchPhase =
  | 'TITLE'
  | 'SWAP_BANNER'
  | 'ACTIVE'
  | 'KILLCAM'
  | 'ROUND_END'
  | 'MATCH_OVER';

export interface InputFrame {
  jiggle: boolean;
  decoy: boolean;
  swing: boolean;
  fire: boolean;
}

export interface ReplayFrame {
  tick: number;
  timeRemainingMs: number;
  runnerX: number;
  runnerAction: RunnerAction;
  actionElapsedMs: number;
  decoyActive: boolean;
  decoyX: number;
  scrambleAlpha: number;
  shotFired: boolean;
  shotOutcome: ShotOutcome | null;
  missDistancePx: number;
  reactionMs: number | null;
}

export interface RoundState {
  tick: number;
  durationMs: number;
  timeRemainingMs: number;
  runnerX: number;
  runnerAction: RunnerAction;
  actionElapsedMs: number;
  jiggleCooldownMs: number;
  decoyCharges: number;
  decoyActive: boolean;
  decoyElapsedMs: number;
  decoyX: number;
  scrambleRemainingMs: number;
  anchorAmmo: number;
  finished: boolean;
  winnerRole: Role | null;
  outcome: RoundOutcome | null;
  reactionMs: number | null;
  missDistancePx: number;
}

export interface PlayerMatchStats {
  roundsWon: number;
  cleanHits: number;
  baitsLanded: number;
  currentBaitStreak: number;
  maxBaitStreak: number;
  fastestReactionMs: number | null;
}

export interface MatchConfig {
  mode: GameMode;
  blitz: boolean;
  seed: number;
  proProfileTag?: string;
}

export interface MatchState {
  config: MatchConfig;
  roundNumber: number;
  winTarget: number;
  p1Role: Role;
  p2Role: Role;
  phase: MatchPhase;
  phaseTimerMs: number;
  isMatchPoint: boolean;
  round: RoundState;
  stats: Record<PlayerId, PlayerMatchStats>;
  winnerPlayer: PlayerId | null;
}

export interface ProTimingProfile {
  tag: string;
  isLiveCapture: boolean;
  anchorReactionMs: {
    p10: number;
    p25: number;
    p50: number;
    p75: number;
    p90: number;
  };
  anchorBaitResistance: number;
  runnerPacing: {
    jiggleWeight: number;
    decoyWeight: number;
    swingWeight: number;
    lateClockSwingBoost: number;
  };
}
