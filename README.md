# Day 10: Musical instrument — Advent of AI Slop

An interactive musical instrument with live composite waveform and real-Hz Fourier spectrum, built for [Advent of AI Slop](https://advent-of-slop.quesma.com) (Day 10, 10 December 2026: *Musical instrument*).

## What it does

Pick an instrument on the left and watch its real-time signal analysis on the right:

- **Instruments**:
  - **Piano** — 2-octave keyboard (`C3`–`B4`) with stiff-string partials, faster high-frequency decay, and hammer transient.
  - **Guitar** — 6-string Karplus-Strong physical plucked strings (`E2`–`E4`) with vertical swipe strumming, clickable frets, and instant chords.
  - **Ukulele** — 4-string nylon Karplus-Strong (`G4 C4 E4 A4`) with swipe strumming and instant chords.
  - **Bell** — 8 graduated chime bars (`C4`–`C5`) with inharmonic metallic overtones (`1 : 2.0 : 2.76 : 4.07 : 5.40`).
- **Live Waveform** — real-time oscilloscope of the composite audio output showing attack, natural decay, chord superposition, and beating.
- **Live Frequency (Hz)** — real-time 8192-point FFT spectrum on a logarithmic frequency axis (`65 Hz – 6 kHz`) with decaying peak-hold trail and live Hz peak detection.

## Sources

None — all instruments are synthesized live in the browser with the Web Audio API (additive synthesis and Jaffe-Smith fractionally tuned Karplus-Strong plucked strings), and all visualizations use HTML5 Canvas and vanilla TypeScript with zero runtime dependencies.

## How it was made

- **Agent**: Antigravity CLI
- **Model**: Gemini
- **Tokens**: built across two iterations (Stage 1 committed at `ac61045`, then redesigned from scratch; exact token count in session summary)

## Commands

```sh
pnpm install
pnpm dev      # http://localhost:5173/
pnpm build    # typecheck and build to dist/
```
