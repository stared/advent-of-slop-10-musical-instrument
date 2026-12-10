import './style.css';
import { FourierAudioEngine, midiToFreq, midiToName } from './audio';
import {
  MAX_HARMONICS,
  WAVE_SAMPLES,
  analyzeWaveform,
  applyPreset,
  createHarmonicsState,
  randomizePhases,
  synthesizeWaveform,
  type PresetName,
} from './fourier';

type ScaleMode = 'pentatonic' | 'chromatic';

const PENTATONIC_OFFSETS = [0, 3, 5, 7, 10, 12, 15, 17, 19, 22, 24]; // A minor pentatonic (11 notes)
const CHROMATIC_OFFSETS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]; // 1 octave A..A (13 notes)

const PENTATONIC_KEYS = ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', ';', "'"];
const CHROMATIC_KEYS = ['a', 'w', 's', 'e', 'd', 'f', 't', 'g', 'y', 'h', 'u', 'j', 'k'];

const PRESETS: Array<{ id: PresetName; label: string }> = [
  { id: 'sine', label: 'Sine' },
  { id: 'triangle', label: 'Triangle' },
  { id: 'saw', label: 'Saw' },
  { id: 'square', label: 'Square' },
  { id: 'clarinet', label: 'Clarinet' },
  { id: 'organ', label: 'Organ' },
  { id: 'clear', label: 'Clear' },
];

const app = document.querySelector<HTMLElement>('#app');
if (app === null) throw new Error('Missing #app in index.html');

const state = createHarmonicsState();
const audio = new FourierAudioEngine();
audio.setHarmonics(state);

let activePreset: PresetName | null = 'saw';
let scaleMode: ScaleMode = 'pentatonic';
let baseMidi = 57; // A3 = 220 Hz
let holdMode = false;
let heldMidi: number | null = null;
let hoverHarmonic: number | null = null;
let drawnGhost: Float32Array | null = null;

// Build DOM
app.innerHTML = `
  <header class="topbar">
    <div class="brand">
      <h1>Fourier Synth</h1>
      <span class="formula">y(t) = Σ aₙ sin(2πnt + φₙ)</span>
    </div>
    <div class="presets" id="presets"></div>
  </header>

  <section class="panel" aria-label="Waveform">
    <div class="panel-head">
      <div class="panel-title">
        <span class="label">Waveform</span>
        <span class="math">y(t)</span>
        <span class="hint">draw to edit</span>
      </div>
      <div class="panel-meta">
        <span id="wave-readout">1 period</span>
      </div>
    </div>
    <div class="canvas-wrap" id="wave-wrap">
      <canvas id="wave-canvas"></canvas>
    </div>
  </section>

  <section class="panel" aria-label="Frequency spectrum">
    <div class="panel-head">
      <div class="panel-title">
        <span class="label">Frequency</span>
        <span class="math">|cₙ|</span>
        <span class="hint">drag bars</span>
      </div>
      <div class="panel-meta">
        <span id="freq-readout"></span>
        <label class="cutoff-control" title="Number of harmonics included in the Fourier sum">
          <span id="cutoff-label">N = ${MAX_HARMONICS}</span>
          <input id="cutoff-slider" type="range" min="1" max="${MAX_HARMONICS}" value="${MAX_HARMONICS}" />
        </label>
      </div>
    </div>
    <div class="canvas-wrap" id="freq-wrap">
      <canvas id="freq-canvas"></canvas>
    </div>
  </section>

  <section class="play-panel" aria-label="Keyboard">
    <div class="play-controls">
      <div class="control-group">
        <button type="button" class="btn" id="hold-btn" title="Hold note continuously while sculpting sound (Space)">
          Hold <span class="kbd">Space</span>
        </button>
      </div>
      <div class="control-group">
        <div class="seg" role="group" aria-label="Scale">
          <button type="button" data-scale="pentatonic" class="active">Pentatonic</button>
          <button type="button" data-scale="chromatic">Chromatic</button>
        </div>
        <button type="button" class="btn" id="oct-down" aria-label="Octave down">−</button>
        <span class="oct-label" id="oct-label">A3</span>
        <button type="button" class="btn" id="oct-up" aria-label="Octave up">+</button>
      </div>
    </div>
    <div class="keys" id="keys"></div>
  </section>
`;

const presetsEl = app.querySelector<HTMLElement>('#presets')!;
const waveCanvas = app.querySelector<HTMLCanvasElement>('#wave-canvas')!;
const freqCanvas = app.querySelector<HTMLCanvasElement>('#freq-canvas')!;
const waveReadout = app.querySelector<HTMLElement>('#wave-readout')!;
const freqReadout = app.querySelector<HTMLElement>('#freq-readout')!;
const cutoffLabel = app.querySelector<HTMLElement>('#cutoff-label')!;
const cutoffSlider = app.querySelector<HTMLInputElement>('#cutoff-slider')!;
const holdBtn = app.querySelector<HTMLButtonElement>('#hold-btn')!;
const octDownBtn = app.querySelector<HTMLButtonElement>('#oct-down')!;
const octUpBtn = app.querySelector<HTMLButtonElement>('#oct-up')!;
const octLabel = app.querySelector<HTMLElement>('#oct-label')!;
const keysEl = app.querySelector<HTMLElement>('#keys')!;
const scaleButtons = Array.from(app.querySelectorAll<HTMLButtonElement>('[data-scale]'));

// Render preset buttons + Shuffle phase button
const presetButtons = new Map<PresetName, HTMLButtonElement>();
for (const { id, label } of PRESETS) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'pill' + (id === activePreset ? ' active' : '');
  btn.textContent = label;
  btn.addEventListener('click', () => {
    applyPreset(state, id);
    activePreset = id;
    drawnGhost = null;
    syncAll();
  });
  presetsEl.append(btn);
  presetButtons.set(id, btn);
}

const divider = document.createElement('span');
divider.className = 'divider';
presetsEl.append(divider);

const phaseBtn = document.createElement('button');
phaseBtn.type = 'button';
phaseBtn.className = 'pill';
phaseBtn.textContent = 'Shuffle φ';
phaseBtn.title = 'Randomize harmonic phases: waveform changes, spectrum and sound stay the same';
phaseBtn.addEventListener('click', () => {
  randomizePhases(state);
  drawnGhost = null;
  syncAll();
});
presetsEl.append(phaseBtn);

function updatePresetHighlight(): void {
  for (const [id, btn] of presetButtons) {
    btn.classList.toggle('active', id === activePreset);
  }
}

function getNotes(): Array<{ midi: number; label: string; key: string; accidental: boolean }> {
  const offsets = scaleMode === 'pentatonic' ? PENTATONIC_OFFSETS : CHROMATIC_OFFSETS;
  const binds = scaleMode === 'pentatonic' ? PENTATONIC_KEYS : CHROMATIC_KEYS;
  return offsets.map((off, i) => {
    const midi = baseMidi + off;
    const label = midiToName(midi);
    return {
      midi,
      label,
      key: binds[i] ?? '',
      accidental: label.includes('#'),
    };
  });
}

const keyButtonMap = new Map<number, HTMLButtonElement>();
let pointerKeyMidi: number | null = null;
const keyboardDownKeys = new Set<string>();

function renderKeys(): void {
  const notes = getNotes();
  keysEl.innerHTML = '';
  keyButtonMap.clear();
  octLabel.textContent = midiToName(baseMidi);

  for (const note of notes) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'key' + (note.accidental ? ' accidental' : '');
    btn.dataset.midi = String(note.midi);
    btn.innerHTML = `<span class="note">${note.label}</span><span class="bind">${note.key.toUpperCase()}</span>`;
    keysEl.append(btn);
    keyButtonMap.set(note.midi, btn);
  }
  updateKeyHighlights();
}

function updateKeyHighlights(): void {
  const active = new Set(audio.activeMidis());
  for (const [midi, btn] of keyButtonMap) {
    btn.classList.toggle('active', active.has(midi));
  }
  updateReadouts();
}

function updateReadouts(): void {
  const f0 = audio.primaryFreq();
  const active = audio.activeMidis();
  const latestMidi = active[active.length - 1];
  if (f0 !== null && latestMidi !== undefined) {
    const label = midiToName(latestMidi);
    waveReadout.textContent =
      active.length > 1 ? `${active.length} notes · ${label} (${f0.toFixed(1)} Hz)` : `${label} · ${f0.toFixed(1)} Hz`;
  } else {
    waveReadout.textContent = '1 period';
  }

  if (hoverHarmonic !== null) {
    const a = state.amp[hoverHarmonic] ?? 0;
    const hz = f0 !== null ? ` · ${(f0 * hoverHarmonic).toFixed(0)} Hz` : '';
    const muted = hoverHarmonic > state.cutoff ? ' (muted)' : '';
    freqReadout.textContent = `n = ${hoverHarmonic}${hz} · ${a.toFixed(2)}${muted}`;
  } else if (f0 !== null) {
    freqReadout.textContent = `f₀ = ${f0.toFixed(1)} Hz`;
  } else {
    freqReadout.textContent = '';
  }
}

function pressNote(midi: number): void {
  if (holdMode) {
    if (heldMidi === midi) {
      audio.noteOff(midi);
      heldMidi = null;
    } else {
      if (heldMidi !== null) audio.noteOff(heldMidi);
      audio.noteOn(midi, midiToFreq(midi));
      heldMidi = midi;
    }
  } else {
    audio.noteOn(midi, midiToFreq(midi));
  }
  updateKeyHighlights();
  drawAll();
}

function releaseNote(midi: number): void {
  if (holdMode) return;
  audio.noteOff(midi);
  updateKeyHighlights();
  drawAll();
}

function toggleHold(): void {
  holdMode = !holdMode;
  holdBtn.classList.toggle('active', holdMode);
  if (holdMode) {
    const active = audio.activeMidis();
    if (active.length === 0) {
      audio.noteOn(baseMidi, midiToFreq(baseMidi));
      heldMidi = baseMidi;
    } else {
      heldMidi = active[active.length - 1] ?? null;
    }
  } else {
    heldMidi = null;
    audio.releaseAll();
  }
  updateKeyHighlights();
  drawAll();
}

holdBtn.addEventListener('click', toggleHold);

// Pointer glissando across keys
function midiFromPoint(clientX: number, clientY: number): number | null {
  const el = document.elementFromPoint(clientX, clientY);
  const keyEl = el?.closest<HTMLElement>('.key');
  if (!keyEl || !keyEl.dataset.midi) return null;
  return Number(keyEl.dataset.midi);
}

keysEl.addEventListener('pointerdown', (e) => {
  const midi = midiFromPoint(e.clientX, e.clientY);
  if (midi === null) return;
  keysEl.setPointerCapture(e.pointerId);
  pointerKeyMidi = midi;
  pressNote(midi);
});

keysEl.addEventListener('pointermove', (e) => {
  if (pointerKeyMidi === null || e.buttons === 0) return;
  const midi = midiFromPoint(e.clientX, e.clientY);
  if (midi === null || midi === pointerKeyMidi) return;
  if (!holdMode) {
    audio.noteOff(pointerKeyMidi);
    audio.noteOn(midi, midiToFreq(midi));
  } else {
    if (heldMidi !== null) audio.noteOff(heldMidi);
    audio.noteOn(midi, midiToFreq(midi));
    heldMidi = midi;
  }
  pointerKeyMidi = midi;
  updateKeyHighlights();
  drawAll();
});

const endKeyPointer = (): void => {
  if (pointerKeyMidi === null) return;
  const midi = pointerKeyMidi;
  pointerKeyMidi = null;
  releaseNote(midi);
};

keysEl.addEventListener('pointerup', endKeyPointer);
keysEl.addEventListener('pointercancel', endKeyPointer);

// Computer keyboard bindings
window.addEventListener('keydown', (e) => {
  if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.target instanceof HTMLInputElement) return;

  if (e.code === 'Space') {
    e.preventDefault();
    toggleHold();
    return;
  }

  const key = e.key.toLowerCase();
  const note = getNotes().find((n) => n.key === key);
  if (!note) return;
  e.preventDefault();
  keyboardDownKeys.add(key);
  pressNote(note.midi);
});

window.addEventListener('keyup', (e) => {
  const key = e.key.toLowerCase();
  if (!keyboardDownKeys.has(key)) return;
  keyboardDownKeys.delete(key);
  const note = getNotes().find((n) => n.key === key);
  if (!note) return;
  releaseNote(note.midi);
});

// Scale & Octave controls
for (const btn of scaleButtons) {
  btn.addEventListener('click', () => {
    const next = btn.dataset.scale as ScaleMode;
    if (next === scaleMode) return;
    scaleMode = next;
    for (const b of scaleButtons) b.classList.toggle('active', b === btn);
    renderKeys();
  });
}

function shiftOctave(delta: number): void {
  const next = Math.max(33, Math.min(81, baseMidi + delta * 12));
  if (next === baseMidi) return;
  baseMidi = next;
  if (holdMode && heldMidi !== null) {
    audio.noteOff(heldMidi);
    heldMidi = baseMidi;
    audio.noteOn(heldMidi, midiToFreq(heldMidi));
  }
  renderKeys();
  drawAll();
}

octDownBtn.addEventListener('click', () => shiftOctave(-1));
octUpBtn.addEventListener('click', () => shiftOctave(1));

// Harmonic cutoff slider
cutoffSlider.addEventListener('input', () => {
  state.cutoff = Number(cutoffSlider.value);
  cutoffLabel.textContent = `N = ${state.cutoff}`;
  drawnGhost = null;
  syncAll();
});

// --- Canvas Rendering ---

function resizeCanvas(canvas: HTMLCanvasElement): { ctx: CanvasRenderingContext2D; w: number; h: number } {
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(rect.width));
  const h = Math.max(1, Math.round(rect.height));
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

function drawWaveform(): void {
  const { ctx, w, h } = resizeCanvas(waveCanvas);
  const padX = 20;
  const padY = 18;
  const plotW = w - padX * 2;
  const plotH = h - padY * 2;
  const midY = padY + plotH / 2;
  const ampY = plotH * 0.45;
  const isPlaying = audio.activeMidis().length > 0;

  ctx.clearRect(0, 0, w, h);

  // Subtle reference grid
  ctx.strokeStyle = '#ece8df';
  ctx.lineWidth = 1;

  // Quarter-period vertical ticks
  for (const frac of [0.25, 0.5, 0.75]) {
    const x = Math.round(padX + plotW * frac) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, padY);
    ctx.lineTo(x, h - padY);
    ctx.stroke();
  }

  // Zero axis
  ctx.strokeStyle = '#dcd6ca';
  ctx.beginPath();
  ctx.moveTo(padX, Math.round(midY) + 0.5);
  ctx.lineTo(w - padX, Math.round(midY) + 0.5);
  ctx.stroke();

  // Raw hand-drawn ghost curve while sketching
  if (drawnGhost) {
    ctx.strokeStyle = 'rgba(198, 53, 39, 0.24)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i <= WAVE_SAMPLES; i++) {
      const x = padX + (i / WAVE_SAMPLES) * plotW;
      const y = midY - (drawnGhost[i % WAVE_SAMPLES] ?? 0) * ampY;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // Reconstructed Fourier waveform
  const samples = synthesizeWaveform(state, WAVE_SAMPLES);
  ctx.strokeStyle = isPlaying ? '#c63527' : '#181715';
  ctx.lineWidth = 2.2;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i <= WAVE_SAMPLES; i++) {
    const x = padX + (i / WAVE_SAMPLES) * plotW;
    const y = midY - (samples[i % WAVE_SAMPLES] ?? 0) * ampY;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

function drawSpectrum(): void {
  const { ctx, w, h } = resizeCanvas(freqCanvas);
  const padX = 20;
  const padTop = 16;
  const padBottom = 26;
  const plotW = w - padX * 2;
  const plotH = h - padTop - padBottom;
  const baseY = padTop + plotH;
  const isPlaying = audio.activeMidis().length > 0;

  ctx.clearRect(0, 0, w, h);

  // Subtle horizontal reference lines (0.5 and 1.0)
  ctx.strokeStyle = '#f0ece4';
  ctx.lineWidth = 1;
  for (const level of [0.5, 1.0]) {
    const y = Math.round(baseY - level * plotH) + 0.5;
    ctx.beginPath();
    ctx.moveTo(padX, y);
    ctx.lineTo(w - padX, y);
    ctx.stroke();
  }

  // Baseline
  ctx.strokeStyle = '#dcd6ca';
  ctx.beginPath();
  ctx.moveTo(padX, Math.round(baseY) + 0.5);
  ctx.lineTo(w - padX, Math.round(baseY) + 0.5);
  ctx.stroke();

  const slotW = plotW / MAX_HARMONICS;
  const barW = Math.max(4, Math.min(20, slotW * 0.56));
  const labelStep = w < 520 ? 2 : 1;

  ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';

  for (let k = 1; k <= MAX_HARMONICS; k++) {
    const cx = padX + (k - 0.5) * slotW;
    const val = state.amp[k] ?? 0;
    const barH = val * plotH;
    const active = k <= state.cutoff;
    const hovered = k === hoverHarmonic;

    // Subtle column hover guide
    if (hovered) {
      ctx.fillStyle = 'rgba(24, 23, 21, 0.04)';
      ctx.fillRect(padX + (k - 1) * slotW, padTop, slotW, plotH);
    }

    // Harmonic bar
    if (barH > 0.5) {
      if (!active) {
        ctx.fillStyle = '#ddd7cb';
      } else if (hovered || isPlaying) {
        ctx.fillStyle = hovered ? '#c63527' : '#181715';
      } else {
        ctx.fillStyle = '#181715';
      }

      const x = Math.round(cx - barW / 2);
      const y = baseY - barH;
      ctx.fillRect(x, y, Math.round(barW), barH);

      // Crisp accent cap when playing
      if (active && isPlaying && !hovered) {
        ctx.fillStyle = '#c63527';
        ctx.fillRect(x, y, Math.round(barW), Math.min(3, barH));
      }
    } else if (hovered) {
      // Zero-level handle dot on hover
      ctx.fillStyle = '#c63527';
      ctx.fillRect(Math.round(cx - barW / 2), baseY - 2, Math.round(barW), 2);
    }

    // Harmonic index label
    if (k === 1 || k % labelStep === 0 || hovered) {
      ctx.fillStyle = hovered ? '#c63527' : active ? '#78736a' : '#c0b9ac';
      ctx.fillText(String(k), cx, baseY + 7);
    }
  }
}

function drawAll(): void {
  drawWaveform();
  drawSpectrum();
}

function syncAll(): void {
  audio.setHarmonics(state);
  updatePresetHighlight();
  updateReadouts();
  drawAll();
}

// --- Waveform Canvas Interaction (Draw -> DFT) ---

let isDrawingWave = false;
let drawBuffer = new Float32Array(WAVE_SAMPLES);
let prevSampleIdx: number | null = null;
let prevSampleVal = 0;

function sampleFromWaveEvent(e: PointerEvent): { idx: number; val: number } {
  const rect = waveCanvas.getBoundingClientRect();
  const padX = 20;
  const padY = 18;
  const plotW = Math.max(1, rect.width - padX * 2);
  const plotH = Math.max(1, rect.height - padY * 2);
  const midY = padY + plotH / 2;
  const ampY = plotH * 0.45;

  const t = Math.max(0, Math.min(0.9999, (e.clientX - rect.left - padX) / plotW));
  const idx = Math.floor(t * WAVE_SAMPLES);
  const val = Math.max(-1, Math.min(1, (midY - (e.clientY - rect.top)) / ampY));
  return { idx, val };
}

function applyWavePoint(idx: number, val: number): void {
  if (prevSampleIdx === null) {
    drawBuffer[idx] = val;
  } else {
    const dist = idx - prevSampleIdx;
    const steps = Math.abs(dist);
    if (steps === 0) {
      drawBuffer[idx] = val;
    } else {
      const dir = Math.sign(dist);
      for (let s = 0; s <= steps; s++) {
        const i = prevSampleIdx + dir * s;
        const frac = s / steps;
        drawBuffer[i] = prevSampleVal + (val - prevSampleVal) * frac;
      }
    }
  }
  prevSampleIdx = idx;
  prevSampleVal = val;
  drawnGhost = drawBuffer;
  analyzeWaveform(drawBuffer, state);
  activePreset = null;
  syncAll();
}

waveCanvas.addEventListener('pointerdown', (e) => {
  waveCanvas.setPointerCapture(e.pointerId);
  isDrawingWave = true;
  drawBuffer = synthesizeWaveform(state, WAVE_SAMPLES);
  prevSampleIdx = null;
  const { idx, val } = sampleFromWaveEvent(e);
  applyWavePoint(idx, val);
});

waveCanvas.addEventListener('pointermove', (e) => {
  if (!isDrawingWave) return;
  const { idx, val } = sampleFromWaveEvent(e);
  applyWavePoint(idx, val);
});

const endWaveDraw = (): void => {
  if (!isDrawingWave) return;
  isDrawingWave = false;
  prevSampleIdx = null;
  drawnGhost = null;
  drawAll();
};

waveCanvas.addEventListener('pointerup', endWaveDraw);
waveCanvas.addEventListener('pointercancel', endWaveDraw);

// --- Frequency Canvas Interaction (Drag bars -> IFFT) ---

let isDraggingFreq = false;
let prevHarmonicIdx: number | null = null;
let prevHarmonicVal = 0;

function harmonicFromFreqEvent(e: PointerEvent): { k: number; val: number } {
  const rect = freqCanvas.getBoundingClientRect();
  const padX = 20;
  const padTop = 16;
  const padBottom = 26;
  const plotW = Math.max(1, rect.width - padX * 2);
  const plotH = Math.max(1, rect.height - padTop - padBottom);
  const baseY = padTop + plotH;

  const xNorm = Math.max(0, Math.min(0.9999, (e.clientX - rect.left - padX) / plotW));
  const k = Math.max(1, Math.min(MAX_HARMONICS, Math.floor(xNorm * MAX_HARMONICS) + 1));
  const raw = (baseY - (e.clientY - rect.top)) / plotH;
  const val = raw < 0.025 ? 0 : Math.min(1, raw);
  return { k, val };
}

function applyFreqPoint(k: number, val: number): void {
  if (prevHarmonicIdx === null) {
    state.amp[k] = val;
    if (val === 0) state.phase[k] = 0;
  } else {
    const dist = k - prevHarmonicIdx;
    const steps = Math.abs(dist);
    if (steps === 0) {
      state.amp[k] = val;
      if (val === 0) state.phase[k] = 0;
    } else {
      const dir = Math.sign(dist);
      for (let s = 0; s <= steps; s++) {
        const idx = prevHarmonicIdx + dir * s;
        const frac = s / steps;
        const v = prevHarmonicVal + (val - prevHarmonicVal) * frac;
        state.amp[idx] = v < 0.025 ? 0 : Math.min(1, v);
        if (state.amp[idx] === 0) state.phase[idx] = 0;
      }
    }
  }
  prevHarmonicIdx = k;
  prevHarmonicVal = val;
  hoverHarmonic = k;
  activePreset = null;
  drawnGhost = null;
  syncAll();
}

freqCanvas.addEventListener('pointerdown', (e) => {
  freqCanvas.setPointerCapture(e.pointerId);
  isDraggingFreq = true;
  prevHarmonicIdx = null;
  const { k, val } = harmonicFromFreqEvent(e);
  applyFreqPoint(k, val);
});

freqCanvas.addEventListener('pointermove', (e) => {
  const { k, val } = harmonicFromFreqEvent(e);
  if (isDraggingFreq) {
    applyFreqPoint(k, val);
  } else if (hoverHarmonic !== k) {
    hoverHarmonic = k;
    updateReadouts();
    drawSpectrum();
  }
});

freqCanvas.addEventListener('pointerleave', () => {
  if (!isDraggingFreq && hoverHarmonic !== null) {
    hoverHarmonic = null;
    updateReadouts();
    drawSpectrum();
  }
});

const endFreqDrag = (): void => {
  isDraggingFreq = false;
  prevHarmonicIdx = null;
};

freqCanvas.addEventListener('pointerup', endFreqDrag);
freqCanvas.addEventListener('pointercancel', endFreqDrag);

// Initial render + responsive resize
renderKeys();
drawAll();

const resizeObserver = new ResizeObserver(() => drawAll());
resizeObserver.observe(waveCanvas);
resizeObserver.observe(freqCanvas);
