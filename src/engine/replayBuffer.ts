import {
  KILLCAM_POST_FRAMES,
  KILLCAM_PRE_FRAMES,
  REPLAY_BUFFER_CAPACITY,
} from './constants';
import type { ReplayFrame } from './types';

export interface ReplayBuffer {
  pushFrame(frame: ReplayFrame): void;
  extractKillcamSlice(preFrames?: number, postFrames?: number): ReplayFrame[];
  resetBuffer(): void;
  getCount(): number;
  getAllFrames(): ReplayFrame[];
}

export function createReplayBuffer(
  capacity: number = REPLAY_BUFFER_CAPACITY,
): ReplayBuffer {
  const cap = Math.max(1, Math.floor(capacity));
  const buffer: Array<ReplayFrame | undefined> = new Array<ReplayFrame | undefined>(cap);
  let head = 0;
  let count = 0;

  function pushFrame(frame: ReplayFrame): void {
    buffer[head] = { ...frame };
    head = (head + 1) % cap;
    if (count < cap) {
      count += 1;
    }
  }

  function getAllFrames(): ReplayFrame[] {
    if (count === 0) {
      return [];
    }
    const oldestIndex = count < cap ? 0 : head;
    const frames: ReplayFrame[] = [];
    for (let i = 0; i < count; i += 1) {
      const item = buffer[(oldestIndex + i) % cap];
      if (item !== undefined) {
        frames.push({ ...item });
      }
    }
    return frames;
  }

  function extractKillcamSlice(
    preFrames: number = KILLCAM_PRE_FRAMES,
    postFrames: number = KILLCAM_POST_FRAMES,
  ): ReplayFrame[] {
    const frames = getAllFrames();
    if (frames.length === 0) {
      return [];
    }

    const pre = Math.max(0, Math.floor(preFrames));
    const post = Math.max(0, Math.floor(postFrames));

    let shotIndex = -1;
    for (let i = frames.length - 1; i >= 0; i -= 1) {
      if (frames[i].shotFired) {
        shotIndex = i;
        break;
      }
    }

    if (shotIndex === -1) {
      shotIndex = frames.length - 1;
    }

    const startIndex = Math.max(0, shotIndex - pre);
    const endIndex = Math.min(frames.length - 1, shotIndex + post);
    return frames.slice(startIndex, endIndex + 1);
  }

  function resetBuffer(): void {
    buffer.fill(undefined);
    head = 0;
    count = 0;
  }

  function getCount(): number {
    return count;
  }

  return {
    pushFrame,
    extractKillcamSlice,
    resetBuffer,
    getCount,
    getAllFrames,
  };
}
