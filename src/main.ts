import './style.css';
import { InstrumentAudioEngine, midiToFreq, midiToName, type InstrumentId } from './audio';
import { LiveScopes } from './scopes';

const app = document.querySelector<HTMLElement>('#app');
if (app === null) throw new Error('Missing #app in index.html');

const audio = new InstrumentAudioEngine();

let currentInstrument: InstrumentId = 'piano';

// Shared cleanup callback when switching instrument views
let cleanupInstrument: (() => void) | null = null;

// Build clean side-by-side shell
app.innerHTML = `
  <header class="topbar">
    <nav class="instrument-tabs" role="tablist" aria-label="Instrument">
      <button type="button" class="instrument-tab active" data-inst="piano" role="tab" aria-selected="true">Piano</button>
      <button type="button" class="instrument-tab" data-inst="guitar" role="tab" aria-selected="false">Guitar</button>
      <button type="button" class="instrument-tab" data-inst="ukulele" role="tab" aria-selected="false">Ukulele</button>
      <button type="button" class="instrument-tab" data-inst="bell" role="tab" aria-selected="false">Bell</button>
    </nav>
    <span class="hint-line" id="hint-line"></span>
  </header>

  <div class="workspace">
    <section class="card instrument-card" aria-label="Instrument">
      <div class="card-head">
        <span class="card-label" id="inst-label">Piano</span>
        <span class="card-meta" id="inst-meta">C3 – B4</span>
      </div>
      <div class="instrument-stage" id="inst-stage"></div>
    </section>

    <div class="scopes-col">
      <section class="card scope-card" aria-label="Live Waveform">
        <div class="card-head">
          <span class="card-label">Waveform</span>
          <span class="card-meta" id="wave-meta">21 ms</span>
        </div>
        <div class="scope-canvas-wrap">
          <canvas id="wave-canvas"></canvas>
        </div>
      </section>

      <section class="card scope-card" aria-label="Live Frequency Spectrum">
        <div class="card-head">
          <span class="card-label">Frequency</span>
          <span class="card-meta" id="freq-meta">65 Hz – 6 kHz</span>
        </div>
        <div class="scope-canvas-wrap">
          <canvas id="freq-canvas"></canvas>
        </div>
      </section>
    </div>
  </div>
`;

const tabButtons = Array.from(app.querySelectorAll<HTMLButtonElement>('.instrument-tab'));
const hintLine = app.querySelector<HTMLElement>('#hint-line')!;
const instLabel = app.querySelector<HTMLElement>('#inst-label')!;
const instMeta = app.querySelector<HTMLElement>('#inst-meta')!;
const instStage = app.querySelector<HTMLElement>('#inst-stage')!;
const waveCanvas = app.querySelector<HTMLCanvasElement>('#wave-canvas')!;
const freqCanvas = app.querySelector<HTMLCanvasElement>('#freq-canvas')!;
const waveMeta = app.querySelector<HTMLElement>('#wave-meta')!;
const freqMeta = app.querySelector<HTMLElement>('#freq-meta')!;

const scopes = new LiveScopes(audio, waveCanvas, freqCanvas, waveMeta, freqMeta);
scopes.start();

// ============================================================================
// 1. PIANO (2 octaves: C3 = 48 .. B4 = 71)
// ============================================================================

interface PianoKeySpec {
  midi: number;
  label: string;
  bind: string;
  black: boolean;
  whiteIndex: number; // position among white keys (for black key alignment)
}

const PIANO_KEYS: PianoKeySpec[] = (() => {
  const whiteBinds = ['z', 'x', 'c', 'v', 'b', 'n', 'm', 'q', 'w', 'e', 'r', 't', 'y', 'u'];
  const blackMap: Record<number, string> = {
    49: 's',
    51: 'd',
    54: 'g',
    56: 'h',
    58: 'j',
    61: '2',
    63: '3',
    66: '5',
    68: '6',
    70: '7',
  };
  const keys: PianoKeySpec[] = [];
  let whiteIdx = 0;
  for (let midi = 48; midi <= 71; midi++) {
    const label = midiToName(midi);
    const black = label.includes('#');
    if (!black) {
      keys.push({ midi, label, bind: whiteBinds[whiteIdx] ?? '', black: false, whiteIndex: whiteIdx });
      whiteIdx++;
    } else {
      keys.push({ midi, label, bind: blackMap[midi] ?? '', black: true, whiteIndex: whiteIdx - 1 });
    }
  }
  return keys;
})();

function mountPiano(): () => void {
  instLabel.textContent = 'Piano';
  instMeta.textContent = 'C3 – B4';
  hintLine.textContent = 'Click, drag, or type keys · Hold multiple keys to hear chords';

  const wrap = document.createElement('div');
  wrap.className = 'piano-wrap';
  const btnByMidi = new Map<number, HTMLButtonElement>();
  const whiteCount = PIANO_KEYS.filter((k) => !k.black).length;

  for (const spec of PIANO_KEYS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.midi = String(spec.midi);
    if (!spec.black) {
      btn.className = 'piano-white';
      btn.innerHTML = `<span class="key-note">${spec.label}</span><span class="key-bind">${spec.bind.toUpperCase()}</span>`;
    } else {
      btn.className = 'piano-black';
      const leftPct = ((spec.whiteIndex + 0.67) / whiteCount) * 100;
      const widthPct = (0.64 / whiteCount) * 100;
      btn.style.left = `${leftPct}%`;
      btn.style.width = `${widthPct}%`;
      btn.innerHTML = `<span class="key-bind">${spec.bind.toUpperCase()}</span>`;
    }
    wrap.append(btn);
    btnByMidi.set(spec.midi, btn);
  }

  instStage.innerHTML = '';
  instStage.append(wrap);

  const pressedCount = new Map<number, number>();
  let pointerMidi: number | null = null;
  const downKeyChars = new Set<string>();

  const press = (midi: number): void => {
    const count = pressedCount.get(midi) ?? 0;
    pressedCount.set(midi, count + 1);
    btnByMidi.get(midi)?.classList.add('active');
    const freq = midiToFreq(midi);
    audio.trigger('piano', `piano-${midi}`, freq, 0.88);
    instMeta.textContent = `${midiToName(midi)} · ${Math.round(freq)} Hz`;
  };

  const release = (midi: number): void => {
    const count = (pressedCount.get(midi) ?? 1) - 1;
    if (count <= 0) {
      pressedCount.delete(midi);
      btnByMidi.get(midi)?.classList.remove('active');
      audio.release(`piano-${midi}`);
    } else {
      pressedCount.set(midi, count);
    }
  };

  const midiAtPoint = (x: number, y: number): number | null => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-midi]');
    return el?.dataset.midi ? Number(el.dataset.midi) : null;
  };

  const onPointerDown = (e: PointerEvent): void => {
    const midi = midiAtPoint(e.clientX, e.clientY);
    if (midi === null) return;
    wrap.setPointerCapture(e.pointerId);
    pointerMidi = midi;
    press(midi);
  };

  const onPointerMove = (e: PointerEvent): void => {
    if (pointerMidi === null || e.buttons === 0) return;
    const midi = midiAtPoint(e.clientX, e.clientY);
    if (midi === null || midi === pointerMidi) return;
    release(pointerMidi);
    pointerMidi = midi;
    press(midi);
  };

  const onPointerEnd = (): void => {
    if (pointerMidi === null) return;
    release(pointerMidi);
    pointerMidi = null;
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    const ch = e.key.toLowerCase();
    const spec = PIANO_KEYS.find((k) => k.bind === ch);
    if (!spec) return;
    e.preventDefault();
    downKeyChars.add(ch);
    press(spec.midi);
  };

  const onKeyUp = (e: KeyboardEvent): void => {
    const ch = e.key.toLowerCase();
    if (!downKeyChars.has(ch)) return;
    downKeyChars.delete(ch);
    const spec = PIANO_KEYS.find((k) => k.bind === ch);
    if (spec) release(spec.midi);
  };

  wrap.addEventListener('pointerdown', onPointerDown);
  wrap.addEventListener('pointermove', onPointerMove);
  wrap.addEventListener('pointerup', onPointerEnd);
  wrap.addEventListener('pointercancel', onPointerEnd);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);

  return () => {
    audio.releaseAll();
    wrap.removeEventListener('pointerdown', onPointerDown);
    wrap.removeEventListener('pointermove', onPointerMove);
    wrap.removeEventListener('pointerup', onPointerEnd);
    wrap.removeEventListener('pointercancel', onPointerEnd);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
  };
}

// ============================================================================
// 2 & 3. GUITAR & UKULELE (Vibrating Strings + Swipe Strum + Instant Chords)
// ============================================================================

interface StringConfig {
  name: string;
  openMidi: number;
  thickness: number;
}

interface ChordDef {
  name: string;
  /** Fret per string from top string to bottom string (-1 = muted). */
  frets: number[];
}

const GUITAR_STRINGS: StringConfig[] = [
  { name: 'E4', openMidi: 64, thickness: 1.2 },
  { name: 'B3', openMidi: 59, thickness: 1.5 },
  { name: 'G3', openMidi: 55, thickness: 1.9 },
  { name: 'D3', openMidi: 50, thickness: 2.4 },
  { name: 'A2', openMidi: 45, thickness: 2.9 },
  { name: 'E2', openMidi: 40, thickness: 3.4 },
];

const GUITAR_CHORDS: ChordDef[] = [
  { name: 'Em', frets: [0, 0, 0, 2, 2, 0] },
  { name: 'C', frets: [0, 1, 0, 2, 3, -1] },
  { name: 'G', frets: [3, 0, 0, 0, 2, 3] },
  { name: 'D', frets: [2, 3, 2, 0, -1, -1] },
  { name: 'Am', frets: [0, 1, 2, 2, 0, -1] },
  { name: 'Open', frets: [0, 0, 0, 0, 0, 0] },
];

const UKULELE_STRINGS: StringConfig[] = [
  { name: 'A4', openMidi: 69, thickness: 1.4 },
  { name: 'E4', openMidi: 64, thickness: 1.7 },
  { name: 'C4', openMidi: 60, thickness: 2.2 },
  { name: 'G4', openMidi: 67, thickness: 1.5 },
];

const UKULELE_CHORDS: ChordDef[] = [
  { name: 'C', frets: [3, 0, 0, 0] },
  { name: 'G', frets: [2, 3, 2, 0] },
  { name: 'Am', frets: [0, 0, 0, 2] },
  { name: 'F', frets: [0, 1, 0, 2] },
  { name: 'Dm', frets: [0, 1, 2, 2] },
  { name: 'Open', frets: [0, 0, 0, 0] },
];

function mountStringInstrument(kind: 'guitar' | 'ukulele'): () => void {
  const strings = kind === 'guitar' ? GUITAR_STRINGS : UKULELE_STRINGS;
  const chords = kind === 'guitar' ? GUITAR_CHORDS : UKULELE_CHORDS;
  const fretCount = 5;

  instLabel.textContent = kind === 'guitar' ? 'Guitar' : 'Ukulele';
  instMeta.textContent = kind === 'guitar' ? 'E2 A2 D3 G3 B3 E4' : 'G4 C4 E4 A4';
  hintLine.textContent = 'Swipe vertically to strum · Click any fret to pluck · Pick a chord or press Space';

  const boardWrap = document.createElement('div');
  boardWrap.className = 'fretboard-wrap';
  const canvas = document.createElement('canvas');
  boardWrap.append(canvas);

  const chordRow = document.createElement('div');
  chordRow.className = 'chord-row';

  instStage.innerHTML = '';
  instStage.append(boardWrap, chordRow);

  const activeFrets = chords[0]!.frets.slice();
  let activeChordName = chords[0]!.name;
  const stringEnergy = new Float32Array(strings.length);
  const stringPhase = new Float32Array(strings.length);
  const strumTimeouts: number[] = [];

  const chordButtons = new Map<string, HTMLButtonElement>();
  const pluckString = (sIdx: number, fretOverride?: number, vel = 0.88): void => {
    const cfg = strings[sIdx];
    if (!cfg) return;
    const fret = fretOverride !== undefined ? fretOverride : (activeFrets[sIdx] ?? 0);
    if (fret < 0) return;
    const midi = cfg.openMidi + fret;
    const freq = midiToFreq(midi);
    audio.trigger(kind, `${kind}-${sIdx}`, freq, vel);
    stringEnergy[sIdx] = 1.0;
    stringPhase[sIdx] = 0;
    instMeta.textContent = `${midiToName(midi)} · ${Math.round(freq)} Hz`;
  };

  const strumAll = (direction: 'down' | 'up' = 'down'): void => {
    while (strumTimeouts.length > 0) {
      window.clearTimeout(strumTimeouts.pop());
    }
    // Downstroke goes from bass (bottom of array) to treble (top of array)
    const order =
      direction === 'down'
        ? Array.from({ length: strings.length }, (_, i) => strings.length - 1 - i)
        : Array.from({ length: strings.length }, (_, i) => i);

    let step = 0;
    for (const sIdx of order) {
      if ((activeFrets[sIdx] ?? 0) < 0) continue;
      const delay = step * 24;
      step++;
      const id = window.setTimeout(() => {
        pluckString(sIdx, undefined, 0.78);
      }, delay);
      strumTimeouts.push(id);
    }
    instMeta.textContent = `${activeChordName} chord`;
  };

  for (const chord of chords) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chord-btn' + (chord.name === activeChordName ? ' active' : '');
    btn.textContent = chord.name;
    btn.addEventListener('click', () => {
      activeChordName = chord.name;
      for (let i = 0; i < strings.length; i++) {
        activeFrets[i] = chord.frets[i] ?? 0;
      }
      for (const [name, b] of chordButtons) {
        b.classList.toggle('active', name === activeChordName);
      }
      strumAll('down');
    });
    chordRow.append(btn);
    chordButtons.set(chord.name, btn);
  }

  // Geometry helper
  const getLayout = () => {
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    const padLeft = 48;
    const padRight = 24;
    const padY = 30;
    const neckW = Math.max(1, w - padLeft - padRight);
    const strumZoneX = padLeft + neckW * 0.74;
    const fretAreaW = strumZoneX - padLeft;
    const stringY = (i: number): number =>
      strings.length === 1 ? h / 2 : padY + (i / (strings.length - 1)) * (h - padY * 2);
    return { w, h, padLeft, padRight, padY, neckW, strumZoneX, fretAreaW, stringY };
  };

  // Animation loop for vibrating strings
  let rafId = 0;
  let lastTime = performance.now();

  const drawFretboard = (now: number): void => {
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;

    const layout = getLayout();
    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.round(layout.w * dpr);
    const targetH = Math.round(layout.h * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, layout.w, layout.h);

    // Subtle acoustic soundhole circle in strum zone
    const holeX = layout.strumZoneX + (layout.w - layout.padRight - layout.strumZoneX) * 0.52;
    const holeY = layout.h / 2;
    const holeR = Math.min(layout.h * 0.34, (layout.w - layout.strumZoneX) * 0.42);
    ctx.beginPath();
    ctx.arc(holeX, holeY, Math.max(18, holeR), 0, Math.PI * 2);
    ctx.fillStyle = '#07090d';
    ctx.fill();
    ctx.strokeStyle = '#1e2636';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Nut line
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(layout.padLeft, layout.padY - 12);
    ctx.lineTo(layout.padLeft, layout.h - layout.padY + 12);
    ctx.stroke();

    // Fret wires (1..fretCount)
    ctx.strokeStyle = '#1f2737';
    ctx.lineWidth = 1.2;
    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = '#536076';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';

    for (let f = 1; f <= fretCount; f++) {
      const x = Math.round(layout.padLeft + (f / fretCount) * layout.fretAreaW) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, layout.padY - 10);
      ctx.lineTo(x, layout.h - layout.padY + 10);
      ctx.stroke();

      const midX = layout.padLeft + ((f - 0.5) / fretCount) * layout.fretAreaW;
      ctx.fillText(String(f), midX, layout.padY - 12);
    }

    // Fretboard inlay dots at frets 3 & 5
    ctx.fillStyle = '#1c2434';
    for (const f of [3, 5]) {
      const midX = layout.padLeft + ((f - 0.5) / fretCount) * layout.fretAreaW;
      ctx.beginPath();
      ctx.arc(midX, layout.h / 2, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Subtle "STRUM" label above soundhole
    ctx.fillStyle = '#475569';
    ctx.font = '9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('STRUM', holeX, layout.padY - 12);

    // Draw each vibrating string
    for (let i = 0; i < strings.length; i++) {
      const cfg = strings[i]!;
      const y = layout.stringY(i);
      const fret = activeFrets[i] ?? 0;
      const energy = stringEnergy[i] ?? 0;

      if (energy > 0.002) {
        stringEnergy[i] = energy * Math.exp(-dt * (kind === 'guitar' ? 2.1 : 2.9));
        stringPhase[i] = (stringPhase[i] ?? 0) + dt * 62;
      } else {
        stringEnergy[i] = 0;
      }

      // Left string name label (or × if muted)
      ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = fret < 0 ? '#475569' : energy > 0.05 ? '#38bdf8' : '#8d99ae';
      ctx.fillText(fret < 0 ? '×' : cfg.name, layout.padLeft - 12, y);

      // Vibrating region starts at fretted position (or nut)
      const fretX =
        fret > 0
          ? layout.padLeft + ((fret - 0.5) / fretCount) * layout.fretAreaW
          : layout.padLeft;

      // Static portion behind fret
      if (fret > 0) {
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = cfg.thickness;
        ctx.beginPath();
        ctx.moveTo(layout.padLeft, y);
        ctx.lineTo(fretX, y);
        ctx.stroke();
      }

      // Active/vibrating string portion
      const endX = layout.w - layout.padRight;
      const amp = energy * 8.5 * Math.sin(stringPhase[i] ?? 0);

      ctx.save();
      ctx.strokeStyle =
        fret < 0 ? '#232a38' : energy > 0.04 ? '#38bdf8' : '#7b879c';
      ctx.lineWidth = cfg.thickness;
      if (energy > 0.06) {
        ctx.shadowColor = 'rgba(56, 189, 248, 0.55)';
        ctx.shadowBlur = 8;
      }
      ctx.beginPath();
      ctx.moveTo(fretX, y);
      if (Math.abs(amp) > 0.15) {
        const midX = (fretX + endX) / 2;
        ctx.quadraticCurveTo(midX, y + amp, endX, y);
      } else {
        ctx.lineTo(endX, y);
      }
      ctx.stroke();
      ctx.restore();

      // Fretted finger dot
      if (fret > 0) {
        ctx.beginPath();
        ctx.arc(fretX, y, 6.5, 0, Math.PI * 2);
        ctx.fillStyle = energy > 0.05 ? '#38bdf8' : '#34d399';
        ctx.fill();
        ctx.strokeStyle = '#090b10';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }

    rafId = requestAnimationFrame(drawFretboard);
  };
  rafId = requestAnimationFrame(drawFretboard);

  // Pointer interaction: swipe vertically across strings to strum, or click frets to pluck
  let dragging = false;
  let lastY: number | null = null;

  const stringIndexNear = (y: number, layout: ReturnType<typeof getLayout>): number => {
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < strings.length; i++) {
      const d = Math.abs(y - layout.stringY(i));
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return best;
  };

  const onPointerDown = (e: PointerEvent): void => {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const layout = getLayout();

    canvas.setPointerCapture(e.pointerId);
    dragging = true;
    lastY = y;

    const sIdx = stringIndexNear(y, layout);
    if (x >= layout.padLeft && x < layout.strumZoneX) {
      // Clicked on fretboard: fret this string & pluck
      const fret = Math.max(1, Math.min(fretCount, Math.ceil(((x - layout.padLeft) / layout.fretAreaW) * fretCount)));
      activeFrets[sIdx] = fret;
      activeChordName = 'Custom';
      for (const b of chordButtons.values()) b.classList.remove('active');
      pluckString(sIdx, fret, 0.9);
    } else if (x < layout.padLeft) {
      // Clicked open string label: set open & pluck
      activeFrets[sIdx] = 0;
      pluckString(sIdx, 0, 0.9);
    } else {
      // Clicked in strum zone: pluck nearest string
      pluckString(sIdx, undefined, 0.88);
    }
  };

  const onPointerMove = (e: PointerEvent): void => {
    if (!dragging || lastY === null) return;
    const rect = canvas.getBoundingClientRect();
    const y = e.clientY - rect.top;
    const layout = getLayout();

    const yMin = Math.min(lastY, y);
    const yMax = Math.max(lastY, y);

    for (let i = 0; i < strings.length; i++) {
      const sy = layout.stringY(i);
      if (sy > yMin && sy <= yMax) {
        pluckString(i, undefined, 0.82);
      }
    }
    lastY = y;
  };

  const onPointerEnd = (): void => {
    dragging = false;
    lastY = null;
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === 'Space') {
      e.preventDefault();
      strumAll('down');
      return;
    }
    const idx = Number(e.key) - 1;
    if (Number.isInteger(idx) && idx >= 0 && idx < strings.length) {
      e.preventDefault();
      pluckString(strings.length - 1 - idx, undefined, 0.9);
    }
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerEnd);
  canvas.addEventListener('pointercancel', onPointerEnd);
  window.addEventListener('keydown', onKeyDown);

  return () => {
    cancelAnimationFrame(rafId);
    while (strumTimeouts.length > 0) window.clearTimeout(strumTimeouts.pop());
    canvas.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointerup', onPointerEnd);
    canvas.removeEventListener('pointercancel', onPointerEnd);
    window.removeEventListener('keydown', onKeyDown);
  };
}

// ============================================================================
// 4. BELL (8 graduated chime bars — inharmonic overtones!)
// ============================================================================

const BELL_NOTES: Array<{ midi: number; bind: string }> = [
  { midi: 60, bind: 'a' }, // C4
  { midi: 62, bind: 's' }, // D4
  { midi: 64, bind: 'd' }, // E4
  { midi: 65, bind: 'f' }, // F4
  { midi: 67, bind: 'g' }, // G4
  { midi: 69, bind: 'h' }, // A4
  { midi: 71, bind: 'j' }, // B4
  { midi: 72, bind: 'k' }, // C5
];

function mountBell(): () => void {
  instLabel.textContent = 'Bell';
  instMeta.textContent = 'C4 – C5 · inharmonic partials';
  hintLine.textContent = 'Click, swipe across bars, or type A–K · Watch the non-harmonic overtones in Hz';

  const wrap = document.createElement('div');
  wrap.className = 'bells-wrap';

  const btnByMidi = new Map<number, HTMLButtonElement>();
  const glowTimers = new Map<number, number>();

  BELL_NOTES.forEach((n, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bell-bar';
    btn.dataset.midi = String(n.midi);
    const heightPct = 100 - idx * 5.8;
    btn.style.height = `${heightPct}%`;
    const freq = Math.round(midiToFreq(n.midi));
    btn.innerHTML = `
      <span class="bell-hz">${freq}</span>
      <span class="key-note">${midiToName(n.midi)}</span>
      <span class="key-bind">${n.bind.toUpperCase()}</span>
    `;
    wrap.append(btn);
    btnByMidi.set(n.midi, btn);
  });

  instStage.innerHTML = '';
  instStage.append(wrap);

  const strike = (midi: number): void => {
    const freq = midiToFreq(midi);
    audio.trigger('bell', `bell-${midi}`, freq, 0.85);
    instMeta.textContent = `${midiToName(midi)} · ${Math.round(freq)} Hz`;

    const btn = btnByMidi.get(midi);
    if (!btn) return;
    btn.classList.add('active');
    const prev = glowTimers.get(midi);
    if (prev) window.clearTimeout(prev);
    glowTimers.set(
      midi,
      window.setTimeout(() => btn.classList.remove('active'), 360),
    );
  };

  let lastMidi: number | null = null;
  let dragging = false;

  const midiAtPoint = (x: number, y: number): number | null => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-midi]');
    return el?.dataset.midi ? Number(el.dataset.midi) : null;
  };

  const onPointerDown = (e: PointerEvent): void => {
    const midi = midiAtPoint(e.clientX, e.clientY);
    if (midi === null) return;
    wrap.setPointerCapture(e.pointerId);
    dragging = true;
    lastMidi = midi;
    strike(midi);
  };

  const onPointerMove = (e: PointerEvent): void => {
    if (!dragging || e.buttons === 0) return;
    const midi = midiAtPoint(e.clientX, e.clientY);
    if (midi === null || midi === lastMidi) return;
    lastMidi = midi;
    strike(midi);
  };

  const onPointerEnd = (): void => {
    dragging = false;
    lastMidi = null;
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    const ch = e.key.toLowerCase();
    const spec = BELL_NOTES.find((n) => n.bind === ch);
    if (!spec) return;
    e.preventDefault();
    strike(spec.midi);
  };

  wrap.addEventListener('pointerdown', onPointerDown);
  wrap.addEventListener('pointermove', onPointerMove);
  wrap.addEventListener('pointerup', onPointerEnd);
  wrap.addEventListener('pointercancel', onPointerEnd);
  window.addEventListener('keydown', onKeyDown);

  return () => {
    for (const id of glowTimers.values()) window.clearTimeout(id);
    wrap.removeEventListener('pointerdown', onPointerDown);
    wrap.removeEventListener('pointermove', onPointerMove);
    wrap.removeEventListener('pointerup', onPointerEnd);
    wrap.removeEventListener('pointercancel', onPointerEnd);
    window.removeEventListener('keydown', onKeyDown);
  };
}

// ============================================================================
// Instrument Switcher
// ============================================================================

function selectInstrument(id: InstrumentId): void {
  if (cleanupInstrument) {
    cleanupInstrument();
    cleanupInstrument = null;
  }
  currentInstrument = id;

  for (const btn of tabButtons) {
    const active = btn.dataset.inst === id;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  }

  switch (id) {
    case 'piano':
      cleanupInstrument = mountPiano();
      break;
    case 'guitar':
      cleanupInstrument = mountStringInstrument('guitar');
      break;
    case 'ukulele':
      cleanupInstrument = mountStringInstrument('ukulele');
      break;
    case 'bell':
      cleanupInstrument = mountBell();
      break;
  }
}

for (const btn of tabButtons) {
  btn.addEventListener('click', () => {
    const id = btn.dataset.inst as InstrumentId;
    if (id !== currentInstrument) selectInstrument(id);
  });
}

// Start with Piano
selectInstrument('piano');
