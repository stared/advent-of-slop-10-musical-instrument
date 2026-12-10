export const MAX_HARMONICS = 24;
export const WAVE_SAMPLES = 256;

export interface HarmonicsState {
  /** Amplitudes for harmonics 1..MAX_HARMONICS (index 0 unused). Values in [0, 1]. */
  amp: Float32Array;
  /** Phases in radians for harmonics 1..MAX_HARMONICS (index 0 unused). */
  phase: Float32Array;
  /** Active harmonic cutoff count (1..MAX_HARMONICS). */
  cutoff: number;
}

export type PresetName = 'sine' | 'triangle' | 'saw' | 'square' | 'clarinet' | 'organ' | 'clear';

export function createHarmonicsState(): HarmonicsState {
  const state: HarmonicsState = {
    amp: new Float32Array(MAX_HARMONICS + 1),
    phase: new Float32Array(MAX_HARMONICS + 1),
    cutoff: MAX_HARMONICS,
  };
  applyPreset(state, 'saw');
  return state;
}

export function applyPreset(state: HarmonicsState, preset: PresetName): void {
  state.amp.fill(0);
  state.phase.fill(0);

  switch (preset) {
    case 'sine':
      state.amp[1] = 1;
      break;

    case 'triangle':
      for (let k = 1; k <= MAX_HARMONICS; k += 2) {
        state.amp[k] = 1 / (k * k);
        state.phase[k] = ((k - 1) / 2) % 2 === 1 ? Math.PI : 0;
      }
      break;

    case 'saw':
      for (let k = 1; k <= MAX_HARMONICS; k++) {
        state.amp[k] = 1 / k;
      }
      break;

    case 'square':
      for (let k = 1; k <= MAX_HARMONICS; k += 2) {
        state.amp[k] = 1 / k;
      }
      break;

    case 'clarinet': {
      // Closed cylindrical pipe: strong odd harmonics, soft even harmonics
      const profile = [0, 1.0, 0.08, 0.72, 0.06, 0.48, 0.05, 0.28, 0.03, 0.14, 0.02, 0.08, 0.01, 0.05];
      for (let k = 1; k < profile.length && k <= MAX_HARMONICS; k++) {
        state.amp[k] = profile[k] ?? 0;
      }
      break;
    }

    case 'organ': {
      // Drawbar-inspired harmonic partials
      const partials: Array<[number, number]> = [
        [1, 0.9],
        [2, 0.75],
        [3, 0.6],
        [4, 0.55],
        [6, 0.35],
        [8, 0.4],
        [12, 0.18],
        [16, 0.14],
      ];
      for (const [k, a] of partials) {
        if (k <= MAX_HARMONICS) state.amp[k] = a;
      }
      break;
    }

    case 'clear':
      break;
  }
}

export function randomizePhases(state: HarmonicsState): void {
  for (let k = 1; k <= MAX_HARMONICS; k++) {
    state.phase[k] = (Math.random() * 2 - 1) * Math.PI;
  }
}

export function zeroPhases(state: HarmonicsState): void {
  state.phase.fill(0);
}

/**
 * Computes Web Audio PeriodicWave real (cos) and imag (sin) arrays,
 * plus the scale factor used so peak never exceeds 1.0 while quiet waves remain quiet.
 */
export function buildPeriodicCoeffs(state: HarmonicsState): {
  real: Float32Array<ArrayBuffer>;
  imag: Float32Array<ArrayBuffer>;
  scale: number;
} {
  const real = new Float32Array(MAX_HARMONICS + 1);
  const imag = new Float32Array(MAX_HARMONICS + 1);
  const limit = Math.min(state.cutoff, MAX_HARMONICS);

  for (let k = 1; k <= limit; k++) {
    const a = state.amp[k] ?? 0;
    if (a <= 0) continue;
    const p = state.phase[k] ?? 0;
    real[k] = a * Math.sin(p);
    imag[k] = a * Math.cos(p);
  }

  // Evaluate peak over one period so audio & visual share exact headroom scaling
  let peak = 0;
  for (let i = 0; i < WAVE_SAMPLES; i++) {
    const t = i / WAVE_SAMPLES;
    let sum = 0;
    for (let k = 1; k <= limit; k++) {
      const r = real[k] ?? 0;
      const im = imag[k] ?? 0;
      if (r === 0 && im === 0) continue;
      const angle = 2 * Math.PI * k * t;
      sum += r * Math.cos(angle) + im * Math.sin(angle);
    }
    const abs = Math.abs(sum);
    if (abs > peak) peak = abs;
  }

  const scale = peak > 1 ? 1 / peak : 1;
  if (scale < 1) {
    for (let k = 1; k <= limit; k++) {
      real[k] = (real[k] ?? 0) * scale;
      imag[k] = (imag[k] ?? 0) * scale;
    }
  }

  return { real, imag, scale };
}

/**
 * Evaluates one period of the Fourier series into a Float32Array of length `samples`.
 */
export function synthesizeWaveform(state: HarmonicsState, samples = WAVE_SAMPLES): Float32Array<ArrayBuffer> {
  const { real, imag } = buildPeriodicCoeffs(state);
  const out = new Float32Array(samples);
  const limit = Math.min(state.cutoff, MAX_HARMONICS);

  for (let i = 0; i < samples; i++) {
    const t = i / samples;
    let sum = 0;
    for (let k = 1; k <= limit; k++) {
      const r = real[k] ?? 0;
      const im = imag[k] ?? 0;
      if (r === 0 && im === 0) continue;
      const angle = 2 * Math.PI * k * t;
      sum += r * Math.cos(angle) + im * Math.sin(angle);
    }
    out[i] = sum;
  }

  return out;
}

/**
 * Decomposes a 1-period sampled waveform into harmonics 1..MAX_HARMONICS via real DFT.
 */
export function analyzeWaveform(samples: Float32Array, state: HarmonicsState): void {
  const M = samples.length;
  const rawAmp = new Float32Array(MAX_HARMONICS + 1);
  const rawPhase = new Float32Array(MAX_HARMONICS + 1);
  let maxAmp = 0;

  for (let k = 1; k <= MAX_HARMONICS; k++) {
    let cosSum = 0;
    let sinSum = 0;
    const freq = (2 * Math.PI * k) / M;
    for (let m = 0; m < M; m++) {
      const y = samples[m] ?? 0;
      const angle = freq * m;
      cosSum += y * Math.cos(angle);
      sinSum += y * Math.sin(angle);
    }
    const r = (2 * cosSum) / M;
    const im = (2 * sinSum) / M;
    const a = Math.hypot(r, im);
    rawAmp[k] = a;
    rawPhase[k] = Math.atan2(r, im);
    if (a > maxAmp) maxAmp = a;
  }

  const norm = maxAmp > 1 ? 1 / maxAmp : 1;
  for (let k = 1; k <= MAX_HARMONICS; k++) {
    const a = (rawAmp[k] ?? 0) * norm;
    const amp = a < 0.005 ? 0 : Math.min(1, a);
    state.amp[k] = amp;
    state.phase[k] = amp > 0 ? (rawPhase[k] ?? 0) : 0;
  }
}
