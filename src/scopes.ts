import { freqToNearestNote, type InstrumentAudioEngine } from './audio';

const MIN_HZ = 65;
const MAX_HZ = 6000;
const LOG_SPAN = Math.log2(MAX_HZ / MIN_HZ);
const FREQ_TICKS: Array<{ hz: number; label: string }> = [
  { hz: 100, label: '100' },
  { hz: 200, label: '200' },
  { hz: 440, label: '440' },
  { hz: 1000, label: '1k' },
  { hz: 2000, label: '2k' },
  { hz: 4000, label: '4k' },
];

const DB_MIN = -86;
const DB_MAX = -12;

function hzToNorm(hz: number): number {
  return Math.log2(hz / MIN_HZ) / LOG_SPAN;
}

function normToHz(u: number): number {
  return MIN_HZ * Math.pow(2, u * LOG_SPAN);
}

function formatHz(hz: number): string {
  if (hz >= 1000) return `${(hz / 1000).toFixed(2)}k`;
  return `${Math.round(hz)}`;
}

export class LiveScopes {
  private audio: InstrumentAudioEngine;
  private waveCanvas: HTMLCanvasElement;
  private freqCanvas: HTMLCanvasElement;
  private waveMeta: HTMLElement;
  private freqMeta: HTMLElement;

  private timeBuf: Float32Array<ArrayBuffer> | null = null;
  private freqBuf: Float32Array<ArrayBuffer> | null = null;
  private peakTrail: Float32Array<ArrayBuffer> = new Float32Array(0);
  private rafId = 0;

  constructor(
    audio: InstrumentAudioEngine,
    waveCanvas: HTMLCanvasElement,
    freqCanvas: HTMLCanvasElement,
    waveMeta: HTMLElement,
    freqMeta: HTMLElement,
  ) {
    this.audio = audio;
    this.waveCanvas = waveCanvas;
    this.freqCanvas = freqCanvas;
    this.waveMeta = waveMeta;
    this.freqMeta = freqMeta;
  }

  public start(): void {
    const loop = (): void => {
      this.render();
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  public stop(): void {
    cancelAnimationFrame(this.rafId);
  }

  private setupCanvas(canvas: HTMLCanvasElement): { ctx: CanvasRenderingContext2D; w: number; h: number } {
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    const targetW = Math.round(w * dpr);
    const targetH = Math.round(h * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  private render(): void {
    const { wave, freq, sampleRate } = this.audio.getAnalysers();
    this.renderWaveform(wave, sampleRate);
    this.renderFrequency(freq, sampleRate);
  }

  private renderWaveform(analyser: AnalyserNode | null, sampleRate: number): void {
    const { ctx, w, h } = this.setupCanvas(this.waveCanvas);
    const padX = 14;
    const padY = 14;
    const plotW = Math.max(1, w - padX * 2);
    const plotH = Math.max(1, h - padY * 2);
    const midY = padY + plotH / 2;
    const ampY = plotH * 0.45;

    ctx.clearRect(0, 0, w, h);

    // Subtle reference grid
    ctx.strokeStyle = '#1b2230';
    ctx.lineWidth = 1;
    for (const level of [-0.5, 0.5]) {
      const y = Math.round(midY - level * ampY) + 0.5;
      ctx.beginPath();
      ctx.moveTo(padX, y);
      ctx.lineTo(w - padX, y);
      ctx.stroke();
    }
    // Zero axis
    ctx.strokeStyle = '#263042';
    ctx.beginPath();
    ctx.moveTo(padX, Math.round(midY) + 0.5);
    ctx.lineTo(w - padX, Math.round(midY) + 0.5);
    ctx.stroke();

    const windowSamples = 1024;
    const windowMs = (windowSamples / sampleRate) * 1000;

    if (!analyser) {
      // Quiet flat trace before audio starts
      ctx.strokeStyle = '#294052';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(padX, midY);
      ctx.lineTo(w - padX, midY);
      ctx.stroke();
      this.waveMeta.textContent = `${windowMs.toFixed(0)} ms`;
      return;
    }

    if (!this.timeBuf || this.timeBuf.length !== analyser.fftSize) {
      this.timeBuf = new Float32Array(analyser.fftSize);
    }
    analyser.getFloatTimeDomainData(this.timeBuf);

    // Measure peak amplitude
    let peak = 0;
    for (let i = 0; i < this.timeBuf.length; i++) {
      const a = Math.abs(this.timeBuf[i] ?? 0);
      if (a > peak) peak = a;
    }

    // Rising zero-crossing trigger in the first half for readable steady waveform
    let start = 0;
    const maxStart = Math.max(1, this.timeBuf.length - windowSamples - 1);
    if (peak > 0.006) {
      let bestScore = -1;
      for (let i = 1; i < maxStart; i++) {
        const prev = this.timeBuf[i - 1] ?? 0;
        const curr = this.timeBuf[i] ?? 0;
        if (prev <= 0 && curr > 0) {
          const slope = curr - prev;
          if (slope > bestScore) {
            bestScore = slope;
            start = i;
          }
        }
      }
    }

    // Gentle auto-gain boost for subtle decay tails while preserving true decay feel
    const displayGain = 1.65;
    const active = peak > 0.002;

    // Draw subtle vertical glow fill under wave when active
    if (active) {
      const grad = ctx.createLinearGradient(0, padY, 0, h - padY);
      grad.addColorStop(0, 'rgba(56, 189, 248, 0.16)');
      grad.addColorStop(0.5, 'rgba(56, 189, 248, 0.02)');
      grad.addColorStop(1, 'rgba(56, 189, 248, 0.16)');

      ctx.beginPath();
      ctx.moveTo(padX, midY);
      for (let i = 0; i < windowSamples; i++) {
        const x = padX + (i / (windowSamples - 1)) * plotW;
        const v = Math.max(-1, Math.min(1, (this.timeBuf[start + i] ?? 0) * displayGain));
        ctx.lineTo(x, midY - v * ampY);
      }
      ctx.lineTo(padX + plotW, midY);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();
    }

    // Main oscilloscope trace
    ctx.save();
    ctx.strokeStyle = active ? '#38bdf8' : '#2a4154';
    ctx.lineWidth = active ? 2 : 1.5;
    ctx.lineJoin = 'round';
    if (active) {
      ctx.shadowColor = 'rgba(56, 189, 248, 0.45)';
      ctx.shadowBlur = 8;
    }
    ctx.beginPath();
    for (let i = 0; i < windowSamples; i++) {
      const x = padX + (i / (windowSamples - 1)) * plotW;
      const v = Math.max(-1, Math.min(1, (this.timeBuf[start + i] ?? 0) * displayGain));
      const y = midY - v * ampY;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();

    if (active) {
      const db = Math.max(-60, Math.round(20 * Math.log10(peak)));
      this.waveMeta.textContent = `${windowMs.toFixed(0)} ms · ${db} dB`;
    } else {
      this.waveMeta.textContent = `${windowMs.toFixed(0)} ms`;
    }
  }

  private renderFrequency(analyser: AnalyserNode | null, sampleRate: number): void {
    const { ctx, w, h } = this.setupCanvas(this.freqCanvas);
    const padX = 14;
    const padTop = 22;
    const padBottom = 24;
    const plotW = Math.max(1, w - padX * 2);
    const plotH = Math.max(1, h - padTop - padBottom);
    const baseY = padTop + plotH;

    ctx.clearRect(0, 0, w, h);

    // Horizontal subtle dB lines
    ctx.strokeStyle = '#181e2b';
    ctx.lineWidth = 1;
    for (const frac of [0.33, 0.66]) {
      const y = Math.round(baseY - frac * plotH) + 0.5;
      ctx.beginPath();
      ctx.moveTo(padX, y);
      ctx.lineTo(w - padX, y);
      ctx.stroke();
    }

    // Vertical logarithmic Hz gridlines & real Hz labels
    ctx.font = '10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const tick of FREQ_TICKS) {
      const x = Math.round(padX + hzToNorm(tick.hz) * plotW) + 0.5;
      ctx.strokeStyle = tick.hz === 440 ? '#243045' : '#181e2b';
      ctx.beginPath();
      ctx.moveTo(x, padTop);
      ctx.lineTo(x, baseY);
      ctx.stroke();

      ctx.fillStyle = tick.hz === 440 ? '#8fa1bc' : '#5f6b80';
      ctx.fillText(tick.label, x, baseY + 6);
    }

    // Unit label on far right of axis
    ctx.textAlign = 'right';
    ctx.fillStyle = '#4e596c';
    ctx.fillText('Hz', w - padX, baseY + 6);

    // Baseline
    ctx.strokeStyle = '#263042';
    ctx.beginPath();
    ctx.moveTo(padX, Math.round(baseY) + 0.5);
    ctx.lineTo(w - padX, Math.round(baseY) + 0.5);
    ctx.stroke();

    if (!analyser) {
      this.freqMeta.textContent = '65 Hz – 6 kHz';
      return;
    }

    const binCount = analyser.frequencyBinCount;
    if (!this.freqBuf || this.freqBuf.length !== binCount) {
      this.freqBuf = new Float32Array(binCount);
    }
    analyser.getFloatFrequencyData(this.freqBuf);

    const cols = Math.max(1, Math.floor(plotW));
    if (this.peakTrail.length !== cols) {
      this.peakTrail = new Float32Array(cols);
    }

    const binHz = sampleRate / analyser.fftSize;
    const colVals = new Float32Array(cols);
    let maxNorm = 0;

    for (let px = 0; px < cols; px++) {
      const hz0 = normToHz(px / cols);
      const hz1 = normToHz((px + 1) / cols);

      let db = DB_MIN;
      if (hz1 - hz0 < binHz * 1.25) {
        // Smooth linear interpolation across FFT bins at low frequencies (no stair-stepping)
        const exactBin = ((hz0 + hz1) * 0.5) / binHz;
        const lo = Math.max(1, Math.floor(exactBin));
        const hi = Math.min(binCount - 1, lo + 1);
        const f = exactBin - lo;
        const vLo = this.freqBuf[lo] ?? DB_MIN;
        const vHi = this.freqBuf[hi] ?? DB_MIN;
        db = vLo + (vHi - vLo) * f;
      } else {
        const b0 = Math.max(1, Math.floor(hz0 / binHz));
        const b1 = Math.min(binCount - 1, Math.ceil(hz1 / binHz));
        for (let b = b0; b <= b1; b++) {
          const v = this.freqBuf[b] ?? DB_MIN;
          if (v > db) db = v;
        }
      }

      const norm = Math.max(0, Math.min(1, (db - DB_MIN) / (DB_MAX - DB_MIN)));
      colVals[px] = norm;
      if (norm > maxNorm) maxNorm = norm;

      // Decaying peak-hold trail so fast high-frequency decay is clearly visible
      const prevTrail = this.peakTrail[px] ?? 0;
      const nextTrail = Math.max(norm, prevTrail - 0.0075);
      this.peakTrail[px] = nextTrail < 0.005 ? 0 : nextTrail;
    }

    // Draw decaying peak-hold ghost line
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.28)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    for (let px = 0; px < cols; px++) {
      const x = padX + px;
      const y = baseY - (this.peakTrail[px] ?? 0) * plotH;
      if (px === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Draw filled live FFT spectrum
    if (maxNorm > 0.01) {
      const grad = ctx.createLinearGradient(0, padTop, 0, baseY);
      grad.addColorStop(0, 'rgba(52, 211, 153, 0.34)');
      grad.addColorStop(1, 'rgba(52, 211, 153, 0.02)');

      ctx.beginPath();
      ctx.moveTo(padX, baseY);
      for (let px = 0; px < cols; px++) {
        const x = padX + px;
        const y = baseY - (colVals[px] ?? 0) * plotH;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(padX + cols - 1, baseY);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();
    }

    // Crisp live spectrum stroke
    ctx.save();
    ctx.strokeStyle = maxNorm > 0.02 ? '#34d399' : '#24423b';
    ctx.lineWidth = 1.8;
    ctx.lineJoin = 'round';
    if (maxNorm > 0.02) {
      ctx.shadowColor = 'rgba(52, 211, 153, 0.4)';
      ctx.shadowBlur = 7;
    }
    ctx.beginPath();
    for (let px = 0; px < cols; px++) {
      const x = padX + px;
      const y = baseY - (colVals[px] ?? 0) * plotH;
      if (px === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();

    // Detect strongest spectral peaks in real Hz (parabolic interpolation on FFT bins)
    const minBin = Math.max(2, Math.floor(MIN_HZ / binHz));
    const maxBin = Math.min(binCount - 2, Math.ceil(MAX_HZ / binHz));
    const candidates: Array<{ hz: number; db: number; x: number; y: number }> = [];

    for (let b = minBin; b <= maxBin; b++) {
      const v = this.freqBuf[b] ?? DB_MIN;
      if (v < -58) continue;
      const prev = this.freqBuf[b - 1] ?? DB_MIN;
      const next = this.freqBuf[b + 1] ?? DB_MIN;
      if (v >= prev && v > next) {
        // Parabolic interpolation for sub-bin Hz accuracy
        const denom = prev - 2 * v + next;
        const shift = Math.abs(denom) > 1e-6 ? 0.5 * ((prev - next) / denom) : 0;
        const hz = (b + Math.max(-0.5, Math.min(0.5, shift))) * binHz;
        if (hz < MIN_HZ || hz > MAX_HZ) continue;
        const norm = Math.max(0, Math.min(1, (v - DB_MIN) / (DB_MAX - DB_MIN)));
        candidates.push({
          hz,
          db: v,
          x: padX + hzToNorm(hz) * plotW,
          y: baseY - norm * plotH,
        });
      }
    }

    candidates.sort((a, b) => b.db - a.db);
    const peaks: typeof candidates = [];
    for (const c of candidates) {
      if (peaks.length >= 3) break;
      if (peaks.every((p) => Math.abs(p.x - c.x) > 48)) {
        peaks.push(c);
      }
    }

    // Draw clean Hz callouts above top peaks
    ctx.font = '10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    for (const p of peaks) {
      ctx.fillStyle = '#34d399';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2);
      ctx.fill();

      const clampedX = Math.max(padX + 24, Math.min(w - padX - 24, p.x));
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText(`${formatHz(p.hz)} Hz`, clampedX, Math.max(padTop + 2, p.y - 5));
    }

    // Update header readout with top detected frequencies in Hz
    if (peaks.length > 0) {
      const sortedByHz = [...peaks].sort((a, b) => a.hz - b.hz);
      const primary = sortedByHz[0]!;
      const note = freqToNearestNote(primary.hz);
      const rest = sortedByHz
        .slice(1)
        .map((p) => `${formatHz(p.hz)} Hz`)
        .join(' · ');
      this.freqMeta.textContent = rest
        ? `${Math.round(primary.hz)} Hz (${note}) · ${rest}`
        : `${Math.round(primary.hz)} Hz (${note})`;
    } else {
      this.freqMeta.textContent = '65 Hz – 6 kHz';
    }
  }
}
