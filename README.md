# Day 10: Fourier Synth — Advent of AI Slop

A minimal, one-page Fourier synthesizer built for [Advent of AI Slop](https://advent-of-slop.quesma.com) (Day 10, 10 December 2026: *Musical instrument*).

## What it does

- **Waveform $y(t)$**: displays one period of the synthesized wave; draw directly on the curve to compute its Fourier series in real time.
- **Frequency $|c_n|$**: displays harmonics $n = 1 \dots 24$; drag across bars to sculpt amplitudes, or adjust the harmonic cutoff slider $N$ to hear the Fourier series converge.
- **Play**: pentatonic (default) or chromatic strip playable by mouse/touch glissando or keyboard, plus a **Hold** (`Space`) drone toggle so you can sculpt timbre while a note sustains.
- **Presets & phase**: one-click Sine, Triangle, Saw, Square, Clarinet, and Organ spectra, plus **Shuffle φ** to randomize harmonic phases (changing the waveform while keeping the spectrum and perceived timbre intact).

## Sources

None — all audio is synthesized live in the browser with the Web Audio API (`PeriodicWave`), and all visuals are rendered with HTML5 Canvas and vanilla TypeScript (zero runtime dependencies).

## How it was made

- **Agent**: Antigravity CLI
- **Model**: Gemini
- **Tokens**: single interactive session (see session usage summary)

## Commands

```sh
pnpm install
pnpm dev      # http://localhost:5173/
pnpm build    # typecheck and build to dist/
```
