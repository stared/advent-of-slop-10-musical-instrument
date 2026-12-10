export type InstrumentId = 'piano' | 'guitar' | 'ukulele' | 'bell';

export interface ActiveNoteInfo {
  id: string;
  freq: number;
  label: string;
  startedAt: number;
}

export class InstrumentAudioEngine {
  private ctx: AudioContext | null = null;
  private mixBus: GainNode | null = null;
  private waveAnalyser: AnalyserNode | null = null;
  private freqAnalyser: AnalyserNode | null = null;
  private sustainedNotes = new Map<string, { stop: (releaseSec?: number) => void }>();

  public ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      const mix = this.ctx.createGain();
      mix.gain.value = 0.85;

      // Subtle master limiter so big chords never clip
      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.value = -8;
      compressor.knee.value = 14;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.14;

      // Dedicated fast time-domain analyser (~42ms at 48kHz)
      const waveAnalyser = this.ctx.createAnalyser();
      waveAnalyser.fftSize = 2048;
      waveAnalyser.smoothingTimeConstant = 0;

      // High-resolution FFT analyser (~5.8Hz bin resolution at 48kHz)
      const freqAnalyser = this.ctx.createAnalyser();
      freqAnalyser.fftSize = 8192;
      freqAnalyser.smoothingTimeConstant = 0.58;
      freqAnalyser.minDecibels = -92;
      freqAnalyser.maxDecibels = -8;

      mix.connect(compressor);
      compressor.connect(waveAnalyser);
      compressor.connect(freqAnalyser);
      compressor.connect(this.ctx.destination);

      this.mixBus = mix;
      this.waveAnalyser = waveAnalyser;
      this.freqAnalyser = freqAnalyser;
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public getAnalysers(): {
    wave: AnalyserNode | null;
    freq: AnalyserNode | null;
    sampleRate: number;
  } {
    return {
      wave: this.waveAnalyser,
      freq: this.freqAnalyser,
      sampleRate: this.ctx?.sampleRate ?? 48000,
    };
  }

  public trigger(instrument: InstrumentId, noteId: string, freq: number, velocity = 0.85): void {
    const ctx = this.ensureContext();
    if (!this.mixBus) return;

    // Retrigger same key cleanly
    const existing = this.sustainedNotes.get(noteId);
    if (existing) {
      existing.stop(0.03);
      this.sustainedNotes.delete(noteId);
    }

    switch (instrument) {
      case 'piano':
        this.playPiano(ctx, this.mixBus, noteId, freq, velocity);
        break;
      case 'guitar':
        this.playPluckedString(ctx, this.mixBus, freq, velocity, 'guitar');
        break;
      case 'ukulele':
        this.playPluckedString(ctx, this.mixBus, freq, velocity, 'ukulele');
        break;
      case 'bell':
        this.playBell(ctx, this.mixBus, freq, velocity);
        break;
    }
  }

  public release(noteId: string): void {
    const active = this.sustainedNotes.get(noteId);
    if (!active) return;
    active.stop(0.45);
    this.sustainedNotes.delete(noteId);
  }

  public releaseAll(): void {
    for (const active of this.sustainedNotes.values()) {
      active.stop(0.2);
    }
    this.sustainedNotes.clear();
  }

  /**
   * Acoustic piano synthesis:
   * - Stiff-string inharmonicity f_k = k * f0 * sqrt(1 + B * k^2)
   * - Higher partials decay significantly faster than fundamental
   * - Unison string pair slight detuning + felt hammer attack transient
   */
  private playPiano(
    ctx: AudioContext,
    dest: AudioNode,
    noteId: string,
    freq: number,
    velocity: number,
  ): void {
    const now = ctx.currentTime;
    const noteGain = ctx.createGain();
    noteGain.gain.setValueAtTime(0.0001, now);
    noteGain.gain.linearRampToValueAtTime(0.32 * velocity, now + 0.006);
    noteGain.connect(dest);

    const oscs: OscillatorNode[] = [];
    const B = 0.00016; // piano string stiffness coefficient
    const partials: Array<{ k: number; amp: number; decay: number; detune?: number }> = [
      { k: 1, amp: 1.0, decay: 2.8, detune: -0.7 },
      { k: 1, amp: 0.55, decay: 2.6, detune: 0.8 },
      { k: 2, amp: 0.52, decay: 1.9 },
      { k: 3, amp: 0.3, decay: 1.25 },
      { k: 4, amp: 0.18, decay: 0.82 },
      { k: 5, amp: 0.11, decay: 0.52 },
      { k: 6, amp: 0.065, decay: 0.34 },
      { k: 7, amp: 0.035, decay: 0.22 },
      { k: 8, amp: 0.02, decay: 0.15 },
    ];

    const pitchScale = Math.max(0.45, Math.min(1.4, 261.63 / freq));
    let maxEnd = now + 0.5;

    for (const p of partials) {
      const f = p.k * freq * Math.sqrt(1 + B * p.k * p.k);
      if (f > ctx.sampleRate * 0.44) continue;

      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now);
      if (p.detune) osc.detune.setValueAtTime(p.detune, now);

      const g = ctx.createGain();
      const decay = p.decay * Math.pow(pitchScale, 0.45);
      const end = now + decay;
      if (end > maxEnd) maxEnd = end;

      g.gain.setValueAtTime(p.amp * 0.42, now);
      g.gain.exponentialRampToValueAtTime(0.0001, end);

      osc.connect(g);
      g.connect(noteGain);
      osc.start(now);
      osc.stop(end + 0.05);
      oscs.push(osc);
    }

    // Soft felt hammer transient
    const noiseLen = Math.floor(ctx.sampleRate * 0.022);
    const noiseBuf = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < noiseLen; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (noiseLen * 0.28));
    }
    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = noiseBuf;
    const noiseFilter = ctx.createBiquadFilter();
    noiseFilter.type = 'bandpass';
    noiseFilter.frequency.value = Math.min(4200, freq * 5.5);
    noiseFilter.Q.value = 1.1;
    const noiseGain = ctx.createGain();
    noiseGain.gain.value = 0.09 * velocity;
    noiseSrc.connect(noiseFilter);
    noiseFilter.connect(noiseGain);
    noiseGain.connect(noteGain);
    noiseSrc.start(now);

    let stopped = false;
    const stop = (releaseSec = 0.45): void => {
      if (stopped) return;
      stopped = true;
      const t = ctx.currentTime;
      noteGain.gain.cancelScheduledValues(t);
      noteGain.gain.setValueAtTime(Math.max(0.0001, noteGain.gain.value), t);
      noteGain.gain.exponentialRampToValueAtTime(0.0001, t + releaseSec);
      window.setTimeout(() => {
        for (const osc of oscs) {
          try {
            osc.stop();
            osc.disconnect();
          } catch {
            // already stopped
          }
        }
        try {
          noteGain.disconnect();
        } catch {
          // ignore
        }
      }, (releaseSec + 0.06) * 1000);
    };

    this.sustainedNotes.set(noteId, { stop });
    window.setTimeout(() => {
      if (this.sustainedNotes.get(noteId)?.stop === stop) {
        this.sustainedNotes.delete(noteId);
      }
    }, (maxEnd - now + 0.1) * 1000);
  }

  /**
   * Karplus-Strong physical plucked-string synthesis for Guitar & Ukulele.
   * Uses a fractionally tuned delay line so chords are accurately pitched,
   * with natural high-frequency damping and acoustic body resonance.
   */
  private playPluckedString(
    ctx: AudioContext,
    dest: AudioNode,
    freq: number,
    velocity: number,
    kind: 'guitar' | 'ukulele',
  ): void {
    const sr = ctx.sampleRate;
    const duration = kind === 'guitar' ? 2.6 : 1.7;
    const totalSamples = Math.floor(sr * duration);
    const buffer = ctx.createBuffer(1, totalSamples, sr);
    const out = buffer.getChannelData(0);

    // Jaffe-Smith fractionally tuned Karplus-Strong delay line (< 0.1 cent accuracy)
    const exactPeriod = sr / freq;
    const blend = kind === 'guitar' ? 0.5 : 0.58; // higher = faster treble rolloff
    // Average of ring[idx] (delay N) and ring[idx+1] (delay N-1) has delay N - (1 - blend)
    let N = Math.max(4, Math.floor(exactPeriod + (1 - blend)));
    let delta = exactPeriod - (N - (1 - blend));
    if (delta < 0.1) {
      N -= 1;
      delta += 1;
    }
    const allpassC = (1 - delta) / (1 + delta);
    const ring = new Float32Array(N);

    // Pluck excitation: smoothed burst (nylon ukulele is rounder than steel guitar)
    const smoothness = kind === 'guitar' ? 0.34 : 0.6;
    let prevNoise = 0;
    let mean = 0;
    for (let i = 0; i < N; i++) {
      const white = Math.random() * 2 - 1;
      prevNoise = smoothness * prevNoise + (1 - smoothness) * white;
      ring[i] = prevNoise;
      mean += prevNoise;
    }
    mean /= N;

    // Remove DC offset and apply pick-position comb shaping
    const pickOffset = Math.max(1, Math.floor(N * (kind === 'guitar' ? 0.19 : 0.27)));
    const shaped = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const a = (ring[i] ?? 0) - mean;
      const b = (ring[(i + pickOffset) % N] ?? 0) - mean;
      shaped[i] = (a - 0.52 * b) * 0.92;
    }
    ring.set(shaped);

    // Frequency-aware loop decay so low & high strings both sustain naturally
    const baseDecay = kind === 'guitar' ? 0.9968 : 0.9942;
    const decayFactor = Math.min(0.9994, Math.pow(baseDecay, 220 / Math.max(82, freq)));

    let idx = 0;
    let prevLp = 0;
    let prevY = 0;

    for (let n = 0; n < totalSamples; n++) {
      const older = ring[idx] ?? 0; // delay N
      const newer = ring[(idx + 1) % N] ?? 0; // delay N - 1
      const lp = decayFactor * (blend * older + (1 - blend) * newer);
      // 1st-order allpass inside feedback loop for exact fractional pitch
      const y = allpassC * lp + prevLp - allpassC * prevY;
      prevLp = lp;
      prevY = y;
      ring[idx] = y;
      out[n] = y;
      idx = (idx + 1) % N;
    }

    // Gentle fade-out at buffer end to prevent any click
    const fadeSamples = Math.floor(sr * 0.04);
    for (let i = 0; i < fadeSamples; i++) {
      const pos = totalSamples - 1 - i;
      out[pos] = (out[pos] ?? 0) * (i / fadeSamples);
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;

    // Acoustic body resonance EQ
    const body = ctx.createBiquadFilter();
    body.type = 'peaking';
    body.frequency.value = kind === 'guitar' ? 135 : 310;
    body.Q.value = 1.4;
    body.gain.value = kind === 'guitar' ? 4.5 : 3.5;

    const air = ctx.createBiquadFilter();
    air.type = 'lowpass';
    air.frequency.value = kind === 'guitar' ? 6800 : 4600;

    const gain = ctx.createGain();
    gain.gain.value = (kind === 'guitar' ? 0.55 : 0.52) * velocity;

    src.connect(body);
    body.connect(air);
    air.connect(gain);
    gain.connect(dest);

    src.start(ctx.currentTime);
  }

  /**
   * Tuned metal bell / chime with authentic inharmonic overtone ratios.
   * Visually contrasts sharply with harmonic strings in the Hz spectrum!
   */
  private playBell(ctx: AudioContext, dest: AudioNode, freq: number, velocity: number): void {
    const now = ctx.currentTime;
    const bellGain = ctx.createGain();
    bellGain.gain.setValueAtTime(0.0001, now);
    bellGain.gain.linearRampToValueAtTime(0.32 * velocity, now + 0.003);
    bellGain.connect(dest);

    // Classic tubular bell / chime inharmonic modes
    const modes: Array<{ ratio: number; amp: number; decay: number; detuneHz?: number }> = [
      { ratio: 1.0, amp: 1.0, decay: 3.4 },
      { ratio: 1.0, amp: 0.35, decay: 3.2, detuneHz: 1.1 }, // gentle natural beating
      { ratio: 2.0, amp: 0.48, decay: 2.2 },
      { ratio: 2.756, amp: 0.38, decay: 1.6 },
      { ratio: 4.07, amp: 0.24, decay: 1.05 },
      { ratio: 5.404, amp: 0.16, decay: 0.65 },
      { ratio: 6.79, amp: 0.09, decay: 0.38 },
    ];

    for (const m of modes) {
      const f = freq * m.ratio + (m.detuneHz ?? 0);
      if (f > ctx.sampleRate * 0.44) continue;

      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now);

      const g = ctx.createGain();
      g.gain.setValueAtTime(m.amp * 0.42, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + m.decay);

      osc.connect(g);
      g.connect(bellGain);
      osc.start(now);
      osc.stop(now + m.decay + 0.05);
    }

    window.setTimeout(() => {
      try {
        bellGain.disconnect();
      } catch {
        // ignore
      }
    }, 3600);
  }
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function midiToName(midi: number): string {
  const name = NOTE_NAMES[((midi % 12) + 12) % 12] ?? 'C';
  const octave = Math.floor(midi / 12) - 1;
  return `${name}${octave}`;
}

export function freqToNearestNote(freq: number): string {
  const midi = Math.round(69 + 12 * Math.log2(freq / 440));
  return midiToName(midi);
}
