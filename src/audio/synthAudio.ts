type AudioContextConstructor = typeof AudioContext;

interface GlobalWithAudio {
  AudioContext?: AudioContextConstructor;
  webkitAudioContext?: AudioContextConstructor;
}

const MASTER_VOLUME = 0.55;

function resolveAudioContextCtor(): AudioContextConstructor | null {
  try {
    const g = globalThis as unknown as GlobalWithAudio;
    if (typeof g.AudioContext === 'function') {
      return g.AudioContext;
    }
    if (typeof g.webkitAudioContext === 'function') {
      return g.webkitAudioContext;
    }
  } catch {
    return null;
  }
  return null;
}

export class SynthAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted: boolean;

  constructor(initialMuted = false) {
    this.muted = initialMuted;
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) {
      return this.ctx;
    }
    const Ctor = resolveAudioContextCtor();
    if (!Ctor) {
      return null;
    }
    try {
      const ctx = new Ctor();
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : MASTER_VOLUME;

      if (typeof ctx.createDynamicsCompressor === 'function') {
        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = -10;
        compressor.ratio.value = 4;
        master.connect(compressor);
        compressor.connect(ctx.destination);
      } else {
        master.connect(ctx.destination);
      }

      this.ctx = ctx;
      this.masterGain = master;
      return ctx;
    } catch {
      return null;
    }
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer | null {
    if (this.noiseBuffer) {
      return this.noiseBuffer;
    }
    try {
      const sampleRate = ctx.sampleRate || 44100;
      const length = Math.floor(sampleRate * 0.25);
      const buffer = ctx.createBuffer(1, length, sampleRate);
      const data = buffer.getChannelData(0);
      let seed = 0x9e3779b9;
      for (let i = 0; i < length; i += 1) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        data[i] = (seed / 0xffffffff) * 2 - 1;
      }
      this.noiseBuffer = buffer;
      return buffer;
    } catch {
      return null;
    }
  }

  private ready(): { ctx: AudioContext; out: GainNode; now: number } | null {
    if (this.muted) {
      return null;
    }
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) {
      return null;
    }
    if (ctx.state === 'suspended') {
      try {
        void ctx.resume().catch(() => {});
      } catch {
        // Ignore resume errors in restricted autoplay contexts
      }
    }
    return { ctx, out: this.masterGain, now: ctx.currentTime };
  }

  unlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) {
      return;
    }
    try {
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
    } catch {
      // Ignore unlock errors
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      try {
        this.masterGain.gain.setValueAtTime(
          muted ? 0 : MASTER_VOLUME,
          this.ctx.currentTime,
        );
      } catch {
        this.masterGain.gain.value = muted ? 0 : MASTER_VOLUME;
      }
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  playTickWarning(): void {
    const audio = this.ready();
    if (!audio) {
      return;
    }
    const { ctx, out, now } = audio;
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(920, now);
      osc.frequency.exponentialRampToValueAtTime(660, now + 0.055);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.14, now + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);

      osc.connect(gain);
      gain.connect(out);
      osc.start(now);
      osc.stop(now + 0.07);
    } catch {
      // Safe no-op
    }
  }

  playJiggle(): void {
    const audio = this.ready();
    if (!audio) {
      return;
    }
    const { ctx, out, now } = audio;
    try {
      // Crisp tactical step tap: short triangle thud + filtered noise click
      const osc = ctx.createOscillator();
      const oscGain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(210, now);
      osc.frequency.exponentialRampToValueAtTime(88, now + 0.048);

      oscGain.gain.setValueAtTime(0.0001, now);
      oscGain.gain.linearRampToValueAtTime(0.22, now + 0.004);
      oscGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);

      osc.connect(oscGain);
      oscGain.connect(out);
      osc.start(now);
      osc.stop(now + 0.06);

      const noiseBuf = this.getNoiseBuffer(ctx);
      if (noiseBuf) {
        const src = ctx.createBufferSource();
        src.buffer = noiseBuf;
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(1400, now);
        filter.Q.setValueAtTime(2.2, now);

        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.0001, now);
        nGain.gain.linearRampToValueAtTime(0.12, now + 0.003);
        nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.035);

        src.connect(filter);
        filter.connect(nGain);
        nGain.connect(out);
        src.start(now);
        src.stop(now + 0.04);
      }
    } catch {
      // Safe no-op
    }
  }

  playHoloDecoy(): void {
    const audio = this.ready();
    if (!audio) {
      return;
    }
    const { ctx, out, now } = audio;
    try {
      const oscA = ctx.createOscillator();
      const oscB = ctx.createOscillator();
      const gain = ctx.createGain();

      oscA.type = 'sine';
      oscA.frequency.setValueAtTime(480, now);
      oscA.frequency.exponentialRampToValueAtTime(1240, now + 0.19);

      oscB.type = 'triangle';
      oscB.frequency.setValueAtTime(725, now);
      oscB.frequency.exponentialRampToValueAtTime(1680, now + 0.21);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.18, now + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.23);

      oscA.connect(gain);
      oscB.connect(gain);
      gain.connect(out);

      oscA.start(now);
      oscB.start(now);
      oscA.stop(now + 0.24);
      oscB.stop(now + 0.24);
    } catch {
      // Safe no-op
    }
  }

  playRailShot(hit: boolean): void {
    const audio = this.ready();
    if (!audio) {
      return;
    }
    const { ctx, out, now } = audio;
    try {
      // Punchy sub-bass drop
      const sub = ctx.createOscillator();
      const subGain = ctx.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(hit ? 175 : 135, now);
      sub.frequency.exponentialRampToValueAtTime(36, now + 0.22);

      subGain.gain.setValueAtTime(0.0001, now);
      subGain.gain.linearRampToValueAtTime(0.55, now + 0.005);
      subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.25);

      sub.connect(subGain);
      subGain.connect(out);
      sub.start(now);
      sub.stop(now + 0.26);

      // Sharp transient crack
      const noiseBuf = this.getNoiseBuffer(ctx);
      if (noiseBuf) {
        const src = ctx.createBufferSource();
        src.buffer = noiseBuf;
        const filter = ctx.createBiquadFilter();
        filter.type = 'highpass';
        filter.frequency.setValueAtTime(hit ? 1600 : 850, now);

        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.0001, now);
        nGain.gain.linearRampToValueAtTime(0.38, now + 0.002);
        nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);

        src.connect(filter);
        filter.connect(nGain);
        nGain.connect(out);
        src.start(now);
        src.stop(now + 0.1);
      }

      // Hit ring vs miss crunch
      const tone = ctx.createOscillator();
      const toneGain = ctx.createGain();
      if (hit) {
        tone.type = 'sine';
        tone.frequency.setValueAtTime(1320, now + 0.01);
        tone.frequency.exponentialRampToValueAtTime(1760, now + 0.18);
        toneGain.gain.setValueAtTime(0.0001, now + 0.01);
        toneGain.gain.linearRampToValueAtTime(0.24, now + 0.02);
        toneGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.21);
      } else {
        tone.type = 'sawtooth';
        tone.frequency.setValueAtTime(260, now);
        tone.frequency.exponentialRampToValueAtTime(84, now + 0.16);
        toneGain.gain.setValueAtTime(0.0001, now);
        toneGain.gain.linearRampToValueAtTime(0.2, now + 0.008);
        toneGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
      }
      tone.connect(toneGain);
      toneGain.connect(out);
      tone.start(now);
      tone.stop(now + 0.22);
    } catch {
      // Safe no-op
    }
  }

  playSlowMoEnter(): void {
    const audio = this.ready();
    if (!audio) {
      return;
    }
    const { ctx, out, now } = audio;
    try {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(380, now);
      osc.frequency.exponentialRampToValueAtTime(95, now + 0.3);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2400, now);
      filter.frequency.exponentialRampToValueAtTime(220, now + 0.3);
      filter.Q.setValueAtTime(3.2, now);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.22, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(out);
      osc.start(now);
      osc.stop(now + 0.34);
    } catch {
      // Safe no-op
    }
  }

  playRoundEnd(anchorWon: boolean): void {
    const audio = this.ready();
    if (!audio) {
      return;
    }
    const { ctx, out, now } = audio;
    try {
      if (anchorWon) {
        // Rising electric chord
        const freqs = [440, 554.37, 659.25];
        for (let i = 0; i < freqs.length; i += 1) {
          const start = now + i * 0.045;
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(freqs[i], start);
          osc.frequency.exponentialRampToValueAtTime(freqs[i] * 1.02, start + 0.22);

          gain.gain.setValueAtTime(0.0001, start);
          gain.gain.linearRampToValueAtTime(0.16, start + 0.015);
          gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.26);

          osc.connect(gain);
          gain.connect(out);
          osc.start(start);
          osc.stop(start + 0.27);
        }
      } else {
        // Glitchy overheat buzz on Runner/bait win
        const pair = [185, 197];
        for (let i = 0; i < pair.length; i += 1) {
          const osc = ctx.createOscillator();
          const filter = ctx.createBiquadFilter();
          const gain = ctx.createGain();

          osc.type = i === 0 ? 'square' : 'sawtooth';
          osc.frequency.setValueAtTime(pair[i], now);
          osc.frequency.setValueAtTime(pair[i] * 0.82, now + 0.09);
          osc.frequency.exponentialRampToValueAtTime(92, now + 0.25);

          filter.type = 'lowpass';
          filter.frequency.setValueAtTime(1150, now);

          gain.gain.setValueAtTime(0.0001, now);
          gain.gain.linearRampToValueAtTime(0.14, now + 0.01);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.27);

          osc.connect(filter);
          filter.connect(gain);
          gain.connect(out);
          osc.start(now);
          osc.stop(now + 0.28);
        }
      }
    } catch {
      // Safe no-op
    }
  }
}

export function createSynthAudio(initialMuted = false): SynthAudio {
  return new SynthAudio(initialMuted);
}
