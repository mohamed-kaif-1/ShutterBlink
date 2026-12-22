/**
 * Deterministic Mulberry32 pseudo-random number generator returning values in [0, 1).
 */
export function createPrng(seed: number): () => number {
  let state = seed >>> 0;
  return (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Samples a floating-point number uniformly in [min, max) using the provided PRNG.
 */
export function randomRange(rng: () => number, min: number, max: number): number {
  return min + rng() * (max - min);
}
