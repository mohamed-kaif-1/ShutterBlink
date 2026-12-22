import {
  BOOTH_STATS_STORAGE_KEY,
  loadBoothStats,
  type BoothStats,
} from '../engine/storage';

export const BOOTH_SYNC_CHANNEL = 'shutterblink_booth_v1';

export type BoothSyncMessage =
  | {
      type: 'STATS_UPDATED';
      stats: BoothStats;
      timestamp: number;
    }
  | {
      type: 'MATCH_COMPLETE';
      winner: string;
      reactionMs: number | null;
      baitStreak: number;
      vsPro: boolean;
      winnerSide: 'PRO' | 'CROWD' | null;
      stats?: BoothStats;
      timestamp: number;
    };

function isValidSyncMessage(data: unknown): data is BoothSyncMessage {
  if (typeof data !== 'object' || data === null) {
    return false;
  }
  const candidate = data as { type?: unknown };
  return (
    candidate.type === 'STATS_UPDATED' || candidate.type === 'MATCH_COMPLETE'
  );
}

export function publishBoothMessage(msg: BoothSyncMessage): void {
  try {
    if (typeof BroadcastChannel === 'function') {
      const channel = new BroadcastChannel(BOOTH_SYNC_CHANNEL);
      channel.postMessage(msg);
      channel.close();
    }
  } catch {
    // Ignore BroadcastChannel unavailability or security restrictions
  }
}

export function subscribeBoothSync(
  onMessage: (msg: BoothSyncMessage) => void,
): () => void {
  let channel: BroadcastChannel | null = null;

  const handleBroadcast = (event: MessageEvent<unknown>) => {
    if (isValidSyncMessage(event.data)) {
      onMessage(event.data);
    }
  };

  const handleStorage = (event: StorageEvent) => {
    if (event.key !== BOOTH_STATS_STORAGE_KEY) {
      return;
    }
    onMessage({
      type: 'STATS_UPDATED',
      stats: loadBoothStats(),
      timestamp: Date.now(),
    });
  };

  try {
    if (typeof BroadcastChannel === 'function') {
      channel = new BroadcastChannel(BOOTH_SYNC_CHANNEL);
      channel.addEventListener('message', handleBroadcast);
    }
  } catch {
    channel = null;
  }

  try {
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('storage', handleStorage);
    }
  } catch {
    // Ignore storage listener errors in non-DOM contexts
  }

  return () => {
    if (channel) {
      try {
        channel.removeEventListener('message', handleBroadcast);
        channel.close();
      } catch {
        // Ignore cleanup errors
      }
      channel = null;
    }

    try {
      if (
        typeof window !== 'undefined' &&
        typeof window.removeEventListener === 'function'
      ) {
        window.removeEventListener('storage', handleStorage);
      }
    } catch {
      // Ignore cleanup errors
    }
  };
}
