export interface SparkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  lifeMs: number;
  maxLifeMs: number;
  color: string;
}

export interface EffectsState {
  hitStopMs: number;
  shakeAmplitude: number;
  shakeOffsetX: number;
  shakeOffsetY: number;
  shakePhase: number;
  beamAlpha: number;
  beamX: number;
  beamHit: boolean;
  flashAlpha: number;
  sparks: SparkParticle[];
}

export const HIT_STOP_DURATION_MS = 60;

export function createEffectsState(): EffectsState {
  return {
    hitStopMs: 0,
    shakeAmplitude: 0,
    shakeOffsetX: 0,
    shakeOffsetY: 0,
    shakePhase: 0,
    beamAlpha: 0,
    beamX: 0.5,
    beamHit: false,
    flashAlpha: 0,
    sparks: [],
  };
}

export function triggerShotEffects(
  effects: EffectsState,
  hit: boolean,
  beamX: number,
): void {
  effects.hitStopMs = HIT_STOP_DURATION_MS;
  effects.shakeAmplitude = hit ? 14 : 9;
  effects.shakePhase = 0;
  effects.shakeOffsetX = effects.shakeAmplitude;
  effects.shakeOffsetY = -effects.shakeAmplitude * 0.5;
  effects.beamAlpha = 1;
  effects.beamX = beamX;
  effects.beamHit = hit;
  effects.flashAlpha = hit ? 0.42 : 0.24;

  const count = hit ? 24 : 14;
  const palette = hit
    ? ['#00F0FF', '#00AEEF', '#FFFFFF', '#7DF9FF']
    : ['#FF3366', '#FFB800', '#FFFFFF'];

  const sparks: SparkParticle[] = [];
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + (i % 3) * 0.19;
    const speed = (hit ? 0.00042 : 0.00028) * (0.55 + ((i * 7) % 10) / 10);
    const maxLifeMs = (hit ? 380 : 280) + ((i * 37) % 160);
    sparks.push({
      x: beamX,
      y: 0.54 + (((i % 5) - 2) * 0.025),
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed * 1.15 - 0.00008,
      lifeMs: maxLifeMs,
      maxLifeMs,
      color: palette[i % palette.length],
    });
  }
  effects.sparks = sparks;
}

export function stepEffects(effects: EffectsState, dtMs: number): void {
  if (dtMs <= 0) {
    return;
  }

  if (effects.hitStopMs > 0) {
    effects.hitStopMs = Math.max(0, effects.hitStopMs - dtMs);
    effects.shakePhase += dtMs * 0.12;
    effects.shakeOffsetX = Math.cos(effects.shakePhase) * effects.shakeAmplitude;
    effects.shakeOffsetY = Math.sin(effects.shakePhase * 1.41) * effects.shakeAmplitude * 0.65;
    return;
  }

  if (effects.shakeAmplitude > 0.05) {
    effects.shakePhase += dtMs * 0.09;
    effects.shakeAmplitude *= Math.pow(0.8, dtMs / 16.6667);
    effects.shakeOffsetX = Math.cos(effects.shakePhase) * effects.shakeAmplitude;
    effects.shakeOffsetY = Math.sin(effects.shakePhase * 1.37) * effects.shakeAmplitude * 0.65;
  } else {
    effects.shakeAmplitude = 0;
    effects.shakeOffsetX = 0;
    effects.shakeOffsetY = 0;
  }

  if (effects.beamAlpha > 0) {
    effects.beamAlpha = Math.max(0, effects.beamAlpha - dtMs / 340);
  }

  if (effects.flashAlpha > 0) {
    effects.flashAlpha = Math.max(0, effects.flashAlpha - dtMs / 180);
  }

  if (effects.sparks.length > 0) {
    const alive: SparkParticle[] = [];
    for (let i = 0; i < effects.sparks.length; i++) {
      const s = effects.sparks[i];
      const nextLife = s.lifeMs - dtMs;
      if (nextLife > 0) {
        s.x += s.vx * dtMs;
        s.y += s.vy * dtMs;
        s.vy += 0.0000014 * dtMs;
        s.lifeMs = nextLife;
        alive.push(s);
      }
    }
    effects.sparks = alive;
  }
}
