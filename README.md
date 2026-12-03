# Digital Mood Ring

*Concept and instructions by Adriana Fiume.*

A single-page, full-screen webcam hand-tracking web artwork. An archival paper veil rendered with a print halftone dot grid covers the screen; moving your hand physically "cleans" the paper away in soft, feathered ink-wipes, revealing a live generative watercolor aura underneath whose colors, form, and rhythm mirror the emotional energy of your gestures.

All hand tracking runs **100% locally** in your browser via MediaPipe Tasks Vision (`HandLandmarker`). Your camera stays on your device — nothing is recorded or uploaded.

---

## Running Locally

Because browsers restrict webcam access (`getUserMedia`) to `localhost` or HTTPS, serve the folder with any static local server (no build step or dependencies to install):

```bash
# Option 1 — Node.js
npx serve .

# Option 2 — Python 3
python -m http.server 8000
```

Then open the printed `http://localhost:...` URL in Chrome, Edge, Firefox, or Safari and click **Tap to begin**.

> **Note:** On the very first launch, MediaPipe loads `@mediapipe/tasks-vision` from jsDelivr and `hand_landmarker.task` (~7 MB) from Google Storage, so an internet connection is required. It uses the GPU delegate when available and falls back automatically to CPU.

---

## How Gestures Map to Emotions

Hand gestures are computed per frame (supporting up to **2 hands**), smoothed with an exponential moving average, debounced for `400ms` to avoid flicker, and blended via soft weights summing to `1` so visual transitions glide over ~1 second.

| Emotion | Label | Hand Gesture | Visual Response |
| :--- | :--- | :--- | :--- |
| **Calm / Peace** | *calm* | Slow, open hand (or idle drift when no hand is shown) | Deep blues & soft teals (`#0B3C6E`, `#1F6F8B`, `#4FB3BF`, `#A8E6E1`), smooth round contours, slow ~5.5s breathing wave |
| **Tension / Anger** | *tension* | Tightly clenched fist | Sharp reds & oranges (`#B3121A`, `#E63B1F`, `#FF7A18`, `#FFB347`), blob contracts into sharp spiky polygonal edges, faster ~1.2s pulse, vibrating shake |
| **Anxiety / Excitement** | *excitement* | Fast, erratic movement (frequent direction reversals & acceleration variance over ~0.6s) | Vivid cycling hues (magenta, electric yellow, cyan, violet), scattered sparks from the hand trail and across the canvas, radiating ripples, jittery contour |
| **Comfort / Grounding** | *grounding* | Still, gently cupped hands close together (or a single moderately curled hand held still) | Warm amber candlelight (`#FFB347`, `#F59E0B`, `#FFD58A`, `#7A3E00`) gathering toward the center, soft vignette, floating light dust drifting inward |

**Conflict priority:** `erratic (excitement) > fist (tension) > cupped (grounding) > calm`.

**Brush size & veil regrowth:**
- Moving your hand **closer** to the camera widens the brush; pulling **farther** away narrows it (estimated from wrist-to-middle-MCP distance).
- Untouched paper veil dots slowly regrow over **10 seconds** (adjustable via the hourglass control or `[` / `]` keys).

---

## Controls & Testing Without a Camera

If no camera is available (or permission is declined), click **Continue with mouse** on the start screen — or simply move your mouse when no webcam hand is detected:

| Input | Action |
| :--- | :--- |
| **Mouse move** | Hand position & speed (fast zig-zags trigger *excitement*) |
| **Left click & hold** | Clenched fist (*tension*) |
| **Double-click** | Toggle cupped hands (*grounding*) |
| **Mouse wheel** | Hand distance from camera (scales brush radius) |
| **Keys `1` – `4`** | Force emotion state: `1` calm, `2` tension, `3` excitement, `4` grounding (press again or `0` for auto) |
| **`?`** | Open / close the **Gesture Cheatsheet** (highlights your live detected mood) |
| **`IT / EN`** | Top-left button switches all UI, gesture guide, and mood labels between Italian and English |
| **`H`** | Toggle the emotion-reactive **Aura Constellation** hand skeleton |
| **`V`** | Switch veil between **paper halftone** (default) and **live camera feed** |
| **`D`** | Toggle debug overlay (21-point landmarks, brush rings, openness, speed, erraticness, weights, FPS) |
| **`P`** | Toggle top-right mirrored camera preview (in paper veil mode) |
| **`L`** | Toggle bottom-center emotion label |
| **`R`** | Reset veil (re-cover entire screen) |
| **`[` / `]`** | Decrease / increase veil regrow time (`4s` – `24s`) |
| **`F`** | Toggle fullscreen |
| **`S`** | Toggle optional scale-based generative harmony (D Lydian *calm*, C# Phrygian *tension*, F# Whole-Tone *excitement*, F Pentatonic Add9 *grounding*) |
| **Right-edge dots** | Manual color tint override (`auto` returns to emotion-driven colors) |

---

## Tweakable Constants (`config.js`)

All sensitivity and aesthetic constants live in [`config.js`](./config.js):

| Setting | Path in `CONFIG` | Default | What to adjust |
| :--- | :--- | :---: | :--- |
| **Fist threshold** | `gesture.fistEdge` / `gesture.fistFloor` | `0.34` / `0.10` | Raise `fistEdge` (e.g. `0.42`) if fists feel hard to trigger; lower it (e.g. `0.26`) if loose hands trigger *tension* too easily |
| **Openness calibration** | `gesture.opennessLow` / `gesture.opennessHigh` | `1.05` / `1.85` | Fingertip-to-wrist ratio normalized to `0..1`; adjust if your camera angle compresses finger lengths |
| **Speed & erratic thresholds** | `gesture.speedStart` / `gesture.speedFull`, `gesture.erraticStart` / `gesture.erraticFull` | `0.30` / `0.62`, `0.35` / `0.70` | Lower `speedStart` / `erraticStart` for more sensitive *excitement* sparks; raise them to require faster waving |
| **Stillness & cupped hands** | `gesture.stillSpeed`, `gesture.stillTime`, `gesture.twoHandDist`, `gesture.cuppedOpennessCenter` | `0.07`, `0.5s`, `0.38`, `0.45` | Increase `twoHandDist` (e.g. `0.46`) or `cuppedMaxSpeed` (`0.18`) to make *grounding* easier to enter |
| **Hysteresis & blend speed** | `gesture.debounceMs`, `gesture.stateBlendTau` | `400ms`, `0.9s` | Raise `debounceMs` for steadier labels; raise `stateBlendTau` (`1.2–1.5`) for slower watercolor transitions |
| **Veil regrow time** | `veil.regrowSeconds` | `10` | Seconds for untouched halftone dots to fully re-cover (also editable live via the UI slider) |
| **Halftone grid & wipe** | `veil.dotSpacing`, `veil.erasePerSample`, `veil.feather` | `15px`, `0.16`, `0.45` | Smaller `dotSpacing` gives finer print halftone; higher `erasePerSample` cleans in a single fast pass |
| **Brush size & distance** | `hand.brushMin` / `hand.brushMax`, `hand.palmSizeMin` / `hand.palmSizeMax` | `46` / `170` px, `0.09` / `0.27` | Widen `brushMax` for dramatic wipes, or narrow `palmSizeMin`/`Max` to match how far you sit from your webcam |

---

## Project Structure

- `index.html` — Page layout, typography, start screen, minimal controls, and credits
- `style.css` — Archival paper & serif "old print" styling, responsive layout, `prefers-reduced-motion`
- `config.js` — All tweakable thresholds, timing, brush, and per-emotion aura parameters
- `noise.js` — Seeded 2D & 3D simplex noise (zero dependencies, zero per-call allocations)
- `handTracker.js` — MediaPipe `HandLandmarker` wrapper (`GPU` with `CPU` fallback, ~30fps throttling, error classification)
- `gestures.js` — Per-hand tracking, gesture feature extraction, priority/hysteresis state machine, soft emotion weights
- `veil.js` — Offscreen archival paper texture and halftone dot veil (or live mirrored camera veil) with feathered ink-wipe & organic regrowth
- `handArt.js` — Emotion-reactive Aura Constellation hand skeleton (smooth 21-point curves, palm mood-ring halo, fingertip comet trails & sparks, two-hand golden grounding arcs)
- `aura.js` — Offscreen generative aura canvas (drifting watercolor blobs, 3-layer Catmull-Rom/spiky central blob, sparks, ripples, dust motes, grain)
- `sound.js` — Optional generative Web Audio scale-based harmony engine (5-voice morphing chord pad, per-mood modal scales, stereo hall reverb, ping-pong delay, gesture-mapped melodies & paper-brush whisper)
- `ui.js` — Start screen, cross-fading emotion caption, palette tint selector, regrow popover, and debug overlay
- `main.js` — 60fps `requestAnimationFrame` loop, resize/DPR handling, mouse/touch/keyboard fallbacks

---

*Concept and instructions by Adriana Fiume.*
