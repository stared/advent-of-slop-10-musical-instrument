import { buildPeriodicCoeffs, type HarmonicsState } from './fourier';

interface Voice {
  osc: OscillatorNode;
  gain: GainNode;
  freq: number;
  releasing: boolean;
}

const VOICE_GAIN = 0.24;
const ATTACK_S = 0.014;
const RELEASE_S = 0.16;

export class FourierAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private wave: PeriodicWave | null = null;
  private voices = new Map<number, Voice>();
  private lastState: HarmonicsState | null = null;

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 14000;
      filter.Q.value = 0.5;

      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.value = -10;
      compressor.knee.value = 12;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.12;

      const master = this.ctx.createGain();
      master.gain.value = 0.85;

      const mix = this.ctx.createGain();
      mix.gain.value = 1;
      mix.connect(filter);
      filter.connect(compressor);
      compressor.connect(master);
      master.connect(this.ctx.destination);
      this.masterGain = mix;
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    if (!this.wave && this.lastState) {
      this.rebuildWave(this.lastState);
    }

    return this.ctx;
  }

  public setHarmonics(state: HarmonicsState): void {
    this.lastState = state;
    if (!this.ctx) return;
    this.rebuildWave(state);
  }

  private rebuildWave(state: HarmonicsState): void {
    if (!this.ctx) return;
    const { real, imag } = buildPeriodicCoeffs(state);
    // Avoid all-zero wave edge case in Web Audio API
    let nonZero = false;
    for (let i = 1; i < real.length; i++) {
      if (real[i] !== 0 || imag[i] !== 0) {
        nonZero = true;
        break;
      }
    }
    if (!nonZero) {
      // Truly silent periodic wave
      const silentReal = new Float32Array(2);
      const silentImag = new Float32Array(2);
      this.wave = this.ctx.createPeriodicWave(silentReal, silentImag, { disableNormalization: true });
    } else {
      this.wave = this.ctx.createPeriodicWave(real, imag, { disableNormalization: true });
    }

    for (const voice of this.voices.values()) {
      voice.osc.setPeriodicWave(this.wave);
    }
  }

  public noteOn(midi: number, freq: number): void {
    const ctx = this.ensureContext();
    if (!this.masterGain) return;

    const existing = this.voices.get(midi);
    if (existing) {
      if (existing.releasing) {
        const now = ctx.currentTime;
        existing.gain.gain.cancelScheduledValues(now);
        existing.gain.gain.setValueAtTime(Math.max(0.0001, existing.gain.gain.value), now);
        existing.gain.gain.linearRampToValueAtTime(VOICE_GAIN, now + ATTACK_S);
        existing.releasing = false;
      }
      return;
    }

    const osc = ctx.createOscillator();
    if (this.wave) {
      osc.setPeriodicWave(this.wave);
    }
    osc.frequency.value = freq;

    const gain = ctx.createGain();
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(VOICE_GAIN, now + ATTACK_S);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);

    this.voices.set(midi, { osc, gain, freq, releasing: false });
  }

  public noteOff(midi: number): void {
    const voice = this.voices.get(midi);
    if (!voice || !this.ctx || voice.releasing) return;

    voice.releasing = true;
    const now = this.ctx.currentTime;
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setValueAtTime(Math.max(0.0001, voice.gain.gain.value), now);
    voice.gain.gain.exponentialRampToValueAtTime(0.0001, now + RELEASE_S);

    window.setTimeout(() => {
      const current = this.voices.get(midi);
      if (current === voice && voice.releasing) {
        try {
          voice.osc.stop();
          voice.osc.disconnect();
          voice.gain.disconnect();
        } catch {
          // Ignore already stopped oscillators
        }
        this.voices.delete(midi);
      }
    }, (RELEASE_S + 0.05) * 1000);
  }

  public releaseAll(): void {
    for (const midi of Array.from(this.voices.keys())) {
      this.noteOff(midi);
    }
  }

  public activeMidis(): number[] {
    const out: number[] = [];
    for (const [midi, voice] of this.voices.entries()) {
      if (!voice.releasing) out.push(midi);
    }
    return out;
  }

  public primaryFreq(): number | null {
    let latest: number | null = null;
    for (const voice of this.voices.values()) {
      if (!voice.releasing) latest = voice.freq;
    }
    return latest;
  }
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function midiToName(midi: number): string {
  const name = NOTE_NAMES[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;
  return `${name}${octave}`;
}
