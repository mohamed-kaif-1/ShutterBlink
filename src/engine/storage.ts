import type { ProTimingProfile } from './types';

export const BOOTH_STATS_STORAGE_KEY = 'shutterblink_booth_stats_v1';
const MAX_LEADERBOARD_ENTRIES = 10;
const NO_HIT_FASTEST_MS = 9999;

export interface StorageLike {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem?(k: string): void;
}

export interface LeaderboardEntry {
  id: string;
  tag: string;
  fastestMs: number;
  baitStreak: number;
  vsProWon: boolean;
  timestamp: number;
}

export interface BoothStats {
  leaderboard: LeaderboardEntry[];
  proWins: number;
  crowdWins: number;
  muted: boolean;
  liveProProfile: ProTimingProfile | null;
}

function createDefaultBoothStats(): BoothStats {
  return {
    leaderboard: [],
    proWins: 0,
    crowdWins: 0,
    muted: false,
    liveProProfile: null,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function sanitizeNonNegativeInt(value: unknown): number {
  if (!isFiniteNumber(value) || value < 0) {
    return 0;
  }
  return Math.floor(value);
}

function sanitizeLeaderboardEntry(
  value: unknown,
  fallbackIndex: number,
): LeaderboardEntry | null {
  if (!isPlainObject(value)) {
    return null;
  }

  if (!isFiniteNumber(value.fastestMs) || value.fastestMs <= 0) {
    return null;
  }

  const tag =
    typeof value.tag === 'string' && value.tag.trim().length > 0
      ? value.tag.trim().slice(0, 24)
      : 'PLAYER';

  const id =
    typeof value.id === 'string' && value.id.trim().length > 0
      ? value.id
      : `entry-${fallbackIndex}-${tag}`;

  return {
    id,
    tag,
    fastestMs: Math.round(value.fastestMs),
    baitStreak: sanitizeNonNegativeInt(value.baitStreak),
    vsProWon: typeof value.vsProWon === 'boolean' ? value.vsProWon : false,
    timestamp: sanitizeNonNegativeInt(value.timestamp),
  };
}

function sanitizeProTimingProfile(value: unknown): ProTimingProfile | null {
  if (!isPlainObject(value)) {
    return null;
  }
  if (typeof value.tag !== 'string' || typeof value.isLiveCapture !== 'boolean') {
    return null;
  }
  if (!isPlainObject(value.anchorReactionMs) || !isPlainObject(value.runnerPacing)) {
    return null;
  }
  if (!isFiniteNumber(value.anchorBaitResistance)) {
    return null;
  }

  const r = value.anchorReactionMs;
  const p = value.runnerPacing;
  if (
    !isFiniteNumber(r.p10) ||
    !isFiniteNumber(r.p25) ||
    !isFiniteNumber(r.p50) ||
    !isFiniteNumber(r.p75) ||
    !isFiniteNumber(r.p90) ||
    r.p10 <= 0 ||
    r.p25 <= 0 ||
    r.p50 <= 0 ||
    r.p75 <= 0 ||
    r.p90 <= 0
  ) {
    return null;
  }

  if (
    !isFiniteNumber(p.jiggleWeight) ||
    !isFiniteNumber(p.decoyWeight) ||
    !isFiniteNumber(p.swingWeight) ||
    !isFiniteNumber(p.lateClockSwingBoost)
  ) {
    return null;
  }

  return {
    tag: value.tag.trim().slice(0, 32) || 'LIVE PRO GHOST',
    isLiveCapture: value.isLiveCapture,
    anchorReactionMs: {
      p10: r.p10,
      p25: r.p25,
      p50: r.p50,
      p75: r.p75,
      p90: r.p90,
    },
    anchorBaitResistance: Math.max(0, Math.min(1, value.anchorBaitResistance)),
    runnerPacing: {
      jiggleWeight: Math.max(0, p.jiggleWeight),
      decoyWeight: Math.max(0, p.decoyWeight),
      swingWeight: Math.max(0, p.swingWeight),
      lateClockSwingBoost: Math.max(0, p.lateClockSwingBoost),
    },
  };
}

function sortAndTrimLeaderboard(entries: LeaderboardEntry[]): LeaderboardEntry[] {
  return [...entries]
    .sort(
      (a, b) =>
        a.fastestMs - b.fastestMs ||
        b.baitStreak - a.baitStreak ||
        a.timestamp - b.timestamp,
    )
    .slice(0, MAX_LEADERBOARD_ENTRIES);
}

function resolveStorage(storage?: StorageLike): StorageLike | undefined {
  if (storage !== undefined) {
    return storage;
  }
  try {
    const ls = (globalThis as { localStorage?: StorageLike }).localStorage;
    if (ls && typeof ls.getItem === 'function' && typeof ls.setItem === 'function') {
      return ls;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function persistBoothStats(stats: BoothStats, storage?: StorageLike): void {
  const target = resolveStorage(storage);
  if (!target) {
    return;
  }
  try {
    target.setItem(BOOTH_STATS_STORAGE_KEY, JSON.stringify(stats));
  } catch {
    // Ignore SecurityError / QuotaExceededError in offline or locked kiosks
  }
}

export function loadBoothStats(storage?: StorageLike): BoothStats {
  const target = resolveStorage(storage);
  if (!target) {
    return createDefaultBoothStats();
  }

  try {
    const raw = target.getItem(BOOTH_STATS_STORAGE_KEY);
    if (!raw) {
      return createDefaultBoothStats();
    }

    const parsed: unknown = JSON.parse(raw);
    if (!isPlainObject(parsed)) {
      return createDefaultBoothStats();
    }

    const sanitizedEntries: LeaderboardEntry[] = [];
    if (Array.isArray(parsed.leaderboard)) {
      for (let i = 0; i < parsed.leaderboard.length; i += 1) {
        const entry = sanitizeLeaderboardEntry(parsed.leaderboard[i], i);
        if (entry !== null) {
          sanitizedEntries.push(entry);
        }
      }
    }

    return {
      leaderboard: sortAndTrimLeaderboard(sanitizedEntries),
      proWins: sanitizeNonNegativeInt(parsed.proWins),
      crowdWins: sanitizeNonNegativeInt(parsed.crowdWins),
      muted: typeof parsed.muted === 'boolean' ? parsed.muted : false,
      liveProProfile: sanitizeProTimingProfile(parsed.liveProProfile),
    };
  } catch {
    return createDefaultBoothStats();
  }
}

export function saveMatchResult(
  result: {
    tag: string;
    fastestMs: number | null;
    baitStreak: number;
    winnerSide: 'PRO' | 'CROWD' | null;
  },
  storage?: StorageLike,
): BoothStats {
  const current = loadBoothStats(storage);
  const nextProWins =
    result.winnerSide === 'PRO' ? current.proWins + 1 : current.proWins;
  const nextCrowdWins =
    result.winnerSide === 'CROWD' ? current.crowdWins + 1 : current.crowdWins;

  const hasCleanShot =
    result.fastestMs !== null &&
    isFiniteNumber(result.fastestMs) &&
    result.fastestMs > 0;
  const hasBaitStreak = isFiniteNumber(result.baitStreak) && result.baitStreak > 0;

  let nextLeaderboard = current.leaderboard;
  if (hasCleanShot || hasBaitStreak) {
    const cleanTag = result.tag.trim().slice(0, 24) || 'PLAYER';
    const now = Date.now();
    const entry: LeaderboardEntry = {
      id: `${now}-${current.leaderboard.length}-${cleanTag}`,
      tag: cleanTag,
      fastestMs: hasCleanShot
        ? Math.round(result.fastestMs as number)
        : NO_HIT_FASTEST_MS,
      baitStreak: hasBaitStreak ? Math.floor(result.baitStreak) : 0,
      vsProWon: result.winnerSide === 'CROWD',
      timestamp: now,
    };
    nextLeaderboard = sortAndTrimLeaderboard([...current.leaderboard, entry]);
  }

  const nextStats: BoothStats = {
    ...current,
    proWins: nextProWins,
    crowdWins: nextCrowdWins,
    leaderboard: nextLeaderboard,
  };

  persistBoothStats(nextStats, storage);
  return nextStats;
}

export function saveLiveProProfile(
  profile: ProTimingProfile | null,
  storage?: StorageLike,
): BoothStats {
  const current = loadBoothStats(storage);
  const nextStats: BoothStats = {
    ...current,
    liveProProfile: profile === null ? null : sanitizeProTimingProfile(profile),
  };
  persistBoothStats(nextStats, storage);
  return nextStats;
}

export function saveMutePreference(muted: boolean, storage?: StorageLike): void {
  const current = loadBoothStats(storage);
  const nextStats: BoothStats = {
    ...current,
    muted: Boolean(muted),
  };
  persistBoothStats(nextStats, storage);
}
