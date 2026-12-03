/* ============================================================
   Digital Mood Ring — generative aura painting (under the veil)
   Concept and instructions by Adriana Fiume.

   Renders a full-screen watercolor/lava-lamp color field + one
   organic noise-deformed central blob layered in 3 translucent
   washes, driven smoothly by blended emotion weights:
     1. CALM / PEACE      — deep blues & soft teals, slow 5.5s breath
     2. TENSION / ANGER   — sharp reds & oranges, contracted angular
                            spiky edges, fast ~1.2s pulse, vibration
     3. ANXIETY / EXCITE  — vivid cycling hues (magenta, electric yellow,
                            cyan, violet), scattered sparks, hand ripples
     4. COMFORT / GROUND  — warm amber ember glow gathering toward center,
                            soft vignette, dust motes drifting inward

   Uses an offscreen aura canvas + pre-allocated typed arrays for
   all contour vertices, sparks, dust motes, and ripples (zero
   per-frame object allocations). Respects prefers-reduced-motion.
   ============================================================ */

import { CONFIG } from "./config.js";
import { createNoise } from "./noise.js";

// Emotion palettes: [baseDark, midDeep, midBright, highlight] in RGB
const PALETTES = {
  calm: [
    [11, 60, 110],    // #0B3C6E deep blue
    [31, 111, 139],   // #1F6F8B ocean teal
    [79, 179, 191],   // #4FB3BF soft teal
    [168, 230, 225],  // #A8E6E1 seafoam mist
  ],
  tension: [
    [179, 18, 26],    // #B3121A sharp red
    [230, 59, 31],    // #E63B1F fiery vermilion
    [255, 122, 24],   // #FF7A18 molten orange
    [255, 179, 71],   // #FFB347 bright ember highlight
  ],
  anxiety: [
    [98, 24, 178],    // deep electric violet
    [230, 32, 154],   // vivid magenta
    [0, 224, 245],    // electric cyan
    [255, 226, 46],   // electric yellow
  ],
  grounding: [
    [122, 62, 0],     // #7A3E00 warm umber depth
    [214, 126, 8],    // deep amber
    [245, 158, 11],   // #F59E0B glowing amber
    [255, 213, 138],  // #FFD58A candlelight gold
  ],
};

// Vivid spark hues for anxiety/excitement
const SPARK_PALETTE = [
  [255, 58, 180],   // magenta
  [255, 232, 56],   // electric yellow
  [48, 240, 255],   // cyan
  [168, 85, 255],   // violet
  [255, 255, 255],  // hot white core
];

function parseHex(hex) {
  if (!hex) return null;
  const h = hex.replace("#", "");
  if (h.length !== 6) return null;
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

/** Rotates an RGB triple's hue by `deg` degrees (fast Rodrigues rotation around (1,1,1)). */
function rotateHue(r, g, b, deg, out, offset) {
  const rad = (deg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const k = (1 - cosA) / 3;
  const s = Math.sqrt(1 / 3) * sinA;

  const nr = (cosA + k) * r + (k - s) * g + (k + s) * b;
  const ng = (k + s) * r + (cosA + k) * g + (k - s) * b;
  const nb = (k - s) * r + (k + s) * g + (cosA + k) * b;

  out[offset] = nr < 0 ? 0 : nr > 255 ? 255 : nr;
  out[offset + 1] = ng < 0 ? 0 : ng > 255 ? 255 : ng;
  out[offset + 2] = nb < 0 ? 0 : nb > 255 ? 255 : nb;
}

function rgbaStr(r, g, b, a) {
  return `rgba(${r | 0},${g | 0},${b | 0},${a.toFixed(3)})`;
}

export class AuraCanvas {
  constructor() {
    this.noise = createNoise(2026);
    this.width = 0;
    this.height = 0;
    this.dpr = 1;

    // Offscreen aura painting buffer
    this.canvas = document.createElement("canvas");
    this.ctx = this.canvas.getContext("2d", { alpha: false });

    // Pre-rendered tileable grain pattern
    this.grainCanvas = this._createGrainTile(220);
    this.grainPattern = null;

    // Reduced motion preference
    this.reducedMotion = false;
    if (typeof window !== "undefined" && window.matchMedia) {
      const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
      this.reducedMotion = mq.matches;
      mq.addEventListener?.("change", (e) => {
        this.reducedMotion = e.matches;
      });
    }

    // Time accumulators (integrated smoothly so period shifts never jump)
    this.time = 0;
    this.driftTime = 0;
    this.breathPhase = 0;
    this.hueAngle = 0;

    // Manual override tint (null = auto)
    this._tintTarget = null;
    this._tintAmount = 0;
    this._tintRgb = new Float32Array([47, 111, 163]);

    // Blended RGB palette (4 stops × 3 channels) — pre-allocated
    this._rgb = new Float32Array(12);
    this._anxRot = new Float32Array(12);

    // Smoothed focal center that gently leans toward active hand(s)
    this._focusX = 0.5;
    this._focusY = 0.5;

    // Background drifting blob seeds
    const bc = CONFIG.aura.blobCount;
    this._bgSeed = new Float32Array(bc * 4);
    for (let i = 0; i < bc; i++) {
      this._bgSeed[i * 4] = i * 3.7 + 1.1;       // x noise seed
      this._bgSeed[i * 4 + 1] = i * 5.3 + 9.4;   // y noise seed
      this._bgSeed[i * 4 + 2] = 0.38 + (i % 3) * 0.12; // base radius factor
      this._bgSeed[i * 4 + 3] = (i % 3) + 1;     // palette color slot (1..3)
    }

    // Pre-allocated contour buffers for the central organic blob (64 vertices)
    this._vertCount = 64;
    this._vx = new Float32Array(this._vertCount);
    this._vy = new Float32Array(this._vertCount);
    this._cosTable = new Float32Array(this._vertCount);
    this._sinTable = new Float32Array(this._vertCount);
    for (let i = 0; i < this._vertCount; i++) {
      const a = (i / this._vertCount) * Math.PI * 2;
      this._cosTable[i] = Math.cos(a);
      this._sinTable[i] = Math.sin(a);
    }

    // Pre-allocated spark particle pool (anxiety / excitement)
    const sm = CONFIG.aura.sparkMax;
    this._sparkMax = sm;
    this._spActive = new Uint8Array(sm);
    this._spX = new Float32Array(sm);
    this._spY = new Float32Array(sm);
    this._spVx = new Float32Array(sm);
    this._spVy = new Float32Array(sm);
    this._spLife = new Float32Array(sm);
    this._spMaxLife = new Float32Array(sm);
    this._spSize = new Float32Array(sm);
    this._spColor = new Uint8Array(sm);
    this._sparkCursor = 0;
    this._sparkAccum = 0;

    // Pre-allocated dust mote pool (comfort / grounding — drifting inward)
    const dm = CONFIG.aura.dustMax;
    this._dustMax = dm;
    this._duActive = new Uint8Array(dm);
    this._duX = new Float32Array(dm);
    this._duY = new Float32Array(dm);
    this._duVx = new Float32Array(dm);
    this._duVy = new Float32Array(dm);
    this._duLife = new Float32Array(dm);
    this._duMaxLife = new Float32Array(dm);
    this._duSize = new Float32Array(dm);
    this._duPhase = new Float32Array(dm);
    this._dustCursor = 0;
    this._dustAccum = 0;

    // Pre-allocated ripple ring pool (anxiety / excitement — radiating from hand)
    const rm = CONFIG.aura.rippleMax;
    this._rippleMax = rm;
    this._rpActive = new Uint8Array(rm);
    this._rpX = new Float32Array(rm);
    this._rpY = new Float32Array(rm);
    this._rpRadius = new Float32Array(rm);
    this._rpMaxRadius = new Float32Array(rm);
    this._rpSpeed = new Float32Array(rm);
    this._rpHue = new Float32Array(rm);
    this._rippleCursor = 0;
    this._rippleCooldown = 0;

    // Reusable blended parameter struct
    this.params = {
      scale: 0.30, amp: 0.10, freq: 1.7, poly: 0, pulse: 5.5,
      drift: 0.35, contrast: 0.45, jitter: 0, shake: 0,
      sparkRate: 0, dustRate: 0, hueSpeed: 0,
      vignette: 0.10, gather: 0, coreGlow: 0.30,
    };
  }

  /** Sets a manual override hex tint (or empty/null to return to auto emotion colors). */
  setTint(hexOrNull) {
    const rgb = parseHex(hexOrNull);
    this._tintTarget = rgb;
  }

  /** Exposes the pre-allocated 4-stop blended RGB palette (12 floats) for hand constellation sync. */
  getPaletteRgb() {
    return this._rgb;
  }

  resize(cssWidth, cssHeight, dpr = 1) {
    this.width = Math.max(1, Math.round(cssWidth));
    this.height = Math.max(1, Math.round(cssHeight));
    this.dpr = Math.min(dpr, 1.5);

    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.grainPattern = this.ctx.createPattern(this.grainCanvas, "repeat");
  }

  _createGrainTile(size) {
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const g = c.getContext("2d");
    const img = g.createImageData(size, size);
    const data = img.data;
    let seed = 88172645;
    for (let i = 0; i < data.length; i += 4) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const v = (seed >>> 24) & 255;
      data[i] = v;
      data[i + 1] = (v * 0.98) | 0;
      data[i + 2] = (v * 0.93) | 0;
      data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    return c;
  }

  /**
   * Advances aura simulation & particles by dt seconds.
   * @param {number} dt      Delta time in seconds
   * @param {object} weights Soft emotion weights { calm, tension, anxiety, grounding }
   * @param {Array}  hands   Active hand slot objects from GestureEngine
   */
  update(dt, weights, hands) {
    const rmScale = this.reducedMotion ? 0.32 : 1;
    const st = CONFIG.aura.states;
    const p = this.params;

    const wc = weights.calm;
    const wt = weights.tension;
    const wa = weights.anxiety;
    const wg = weights.grounding;

    // Blend all visual parameters smoothly using soft weights
    p.scale     = st.calm.scale     * wc + st.tension.scale     * wt + st.anxiety.scale     * wa + st.grounding.scale     * wg;
    p.amp       = st.calm.amp       * wc + st.tension.amp       * wt + st.anxiety.amp       * wa + st.grounding.amp       * wg;
    p.freq      = st.calm.freq      * wc + st.tension.freq      * wt + st.anxiety.freq      * wa + st.grounding.freq      * wg;
    p.poly      = st.calm.poly      * wc + st.tension.poly      * wt + st.anxiety.poly      * wa + st.grounding.poly      * wg;
    p.pulse     = st.calm.pulse     * wc + st.tension.pulse     * wt + st.anxiety.pulse     * wa + st.grounding.pulse     * wg;
    p.drift     = st.calm.drift     * wc + st.tension.drift     * wt + st.anxiety.drift     * wa + st.grounding.drift     * wg;
    p.contrast  = st.calm.contrast  * wc + st.tension.contrast  * wt + st.anxiety.contrast  * wa + st.grounding.contrast  * wg;
    p.jitter    = st.calm.jitter    * wc + st.tension.jitter    * wt + st.anxiety.jitter    * wa + st.grounding.jitter    * wg;
    p.shake     = st.calm.shake     * wc + st.tension.shake     * wt + st.anxiety.shake     * wa + st.grounding.shake     * wg;
    p.sparkRate = st.calm.sparkRate * wc + st.tension.sparkRate * wt + st.anxiety.sparkRate * wa + st.grounding.sparkRate * wg;
    p.dustRate  = st.calm.dustRate  * wc + st.tension.dustRate  * wt + st.anxiety.dustRate  * wa + st.grounding.dustRate  * wg;
    p.hueSpeed  = st.calm.hueSpeed  * wc + st.tension.hueSpeed  * wt + st.anxiety.hueSpeed  * wa + st.grounding.hueSpeed  * wg;
    p.vignette  = st.calm.vignette  * wc + st.tension.vignette  * wt + st.anxiety.vignette  * wa + st.grounding.vignette  * wg;
    p.gather    = st.calm.gather    * wc + st.tension.gather    * wt + st.anxiety.gather    * wa + st.grounding.gather    * wg;
    p.coreGlow  = st.calm.coreGlow  * wc + st.tension.coreGlow  * wt + st.anxiety.coreGlow  * wa + st.grounding.coreGlow  * wg;

    if (this.reducedMotion) {
      p.shake = 0;
      p.jitter *= 0.2;
      p.sparkRate *= 0.28;
      p.hueSpeed *= 0.25;
    }

    // Advance integrated clocks
    this.time += dt;
    this.driftTime += dt * p.drift * rmScale;
    const pulsePeriod = Math.max(0.6, p.pulse / (this.reducedMotion ? 0.45 : 1));
    this.breathPhase = (this.breathPhase + (Math.PI * 2 * dt) / pulsePeriod) % (Math.PI * 200);
    this.hueAngle = (this.hueAngle + p.hueSpeed * dt) % 360;

    // Smoothly ease manual override tint in/out
    const tintLerp = 1 - Math.exp(-dt * 4.5);
    if (this._tintTarget) {
      this._tintAmount += (1 - this._tintAmount) * tintLerp;
      this._tintRgb[0] += (this._tintTarget[0] - this._tintRgb[0]) * tintLerp;
      this._tintRgb[1] += (this._tintTarget[1] - this._tintRgb[1]) * tintLerp;
      this._tintRgb[2] += (this._tintTarget[2] - this._tintRgb[2]) * tintLerp;
    } else {
      this._tintAmount += (0 - this._tintAmount) * tintLerp;
    }

    // Compute current 4-stop blended palette
    this._computePalette(wc, wt, wa, wg);

    // Gently attract central focal point toward hand(s), EXCEPT when tension/grounding pulls to center
    let targetFx = 0.5;
    let targetFy = 0.5;
    if (hands && hands.length > 0) {
      let ax = 0, ay = 0;
      for (let i = 0; i < hands.length; i++) {
        ax += hands[i].x;
        ay += hands[i].y;
      }
      ax /= hands.length;
      ay /= hands.length;
      const pull = (1 - Math.max(wt * 0.75, p.gather * 0.85)) * 0.22;
      targetFx = 0.5 + (ax - 0.5) * pull;
      targetFy = 0.5 + (ay - 0.5) * pull;
    }
    const fLerp = 1 - Math.exp(-dt * 2.2);
    this._focusX += (targetFx - this._focusX) * fLerp;
    this._focusY += (targetFy - this._focusY) * fLerp;

    // Update particle systems
    this._updateSparks(dt, wa, hands);
    this._updateRipples(dt, wa, hands);
    this._updateDust(dt, wg);
  }

  _computePalette(wc, wt, wa, wg) {
    // Rotate anxiety hues smoothly for electric cycling
    for (let s = 0; s < 4; s++) {
      const src = PALETTES.anxiety[s];
      rotateHue(src[0], src[1], src[2], this.hueAngle + s * 18, this._anxRot, s * 3);
    }

    for (let s = 0; s < 4; s++) {
      const o = s * 3;
      const pc = PALETTES.calm[s];
      const pt = PALETTES.tension[s];
      const pg = PALETTES.grounding[s];

      let r = pc[0] * wc + pt[0] * wt + this._anxRot[o]     * wa + pg[0] * wg;
      let g = pc[1] * wc + pt[1] * wt + this._anxRot[o + 1] * wa + pg[1] * wg;
      let b = pc[2] * wc + pt[2] * wt + this._anxRot[o + 2] * wa + pg[2] * wg;

      // Apply manual palette tint if selected (preserving luminance hierarchy across the 4 stops)
      if (this._tintAmount > 0.002) {
        const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        const stopGain = 0.36 + s * 0.32;
        const tr = Math.min(255, this._tintRgb[0] * (0.45 + stopGain * 0.75) + s * 18 * lum);
        const tg = Math.min(255, this._tintRgb[1] * (0.45 + stopGain * 0.75) + s * 18 * lum);
        const tb = Math.min(255, this._tintRgb[2] * (0.45 + stopGain * 0.75) + s * 18 * lum);
        const k = this._tintAmount * 0.86;
        r = r + (tr - r) * k;
        g = g + (tg - g) * k;
        b = b + (tb - b) * k;
      }

      this._rgb[o] = r;
      this._rgb[o + 1] = g;
      this._rgb[o + 2] = b;
    }
  }

  _updateSparks(dt, anxietyWeight, hands) {
    const w = this.width || 1000;
    const h = this.height || 700;

    // Emit sparks both from active hand trails and scattered across the canvas
    if (this.params.sparkRate > 1 && anxietyWeight > 0.12) {
      this._sparkAccum += this.params.sparkRate * dt;
      const toSpawn = Math.min(18, Math.floor(this._sparkAccum));
      this._sparkAccum -= toSpawn;

      for (let n = 0; n < toSpawn; n++) {
        const idx = this._sparkCursor;
        this._sparkCursor = (this._sparkCursor + 1) % this._sparkMax;

        const fromHand = hands && hands.length > 0 && Math.random() < 0.65;
        let sx, sy;
        if (fromHand) {
          const hand = hands[(Math.random() * hands.length) | 0];
          const spread = hand.brushRadius * 0.65;
          sx = hand.x * w + (Math.random() - 0.5) * spread;
          sy = hand.y * h + (Math.random() - 0.5) * spread;
        } else {
          sx = Math.random() * w;
          sy = Math.random() * h;
        }

        const ang = Math.random() * Math.PI * 2;
        const spd = 75 + Math.random() * 260;

        this._spActive[idx] = 1;
        this._spX[idx] = sx;
        this._spY[idx] = sy;
        this._spVx[idx] = Math.cos(ang) * spd;
        this._spVy[idx] = Math.sin(ang) * spd;
        this._spMaxLife[idx] = 0.28 + Math.random() * 0.45;
        this._spLife[idx] = this._spMaxLife[idx];
        this._spSize[idx] = 1.6 + Math.random() * 3.4;
        this._spColor[idx] = (Math.random() * SPARK_PALETTE.length) | 0;
      }
    }

    // Integrate active sparks
    const drag = Math.exp(-3.2 * dt);
    for (let i = 0; i < this._sparkMax; i++) {
      if (!this._spActive[i]) continue;
      this._spLife[i] -= dt;
      if (this._spLife[i] <= 0) {
        this._spActive[i] = 0;
        continue;
      }
      this._spVx[i] *= drag;
      this._spVy[i] *= drag;
      this._spX[i] += this._spVx[i] * dt;
      this._spY[i] += this._spVy[i] * dt;
    }
  }

  _updateRipples(dt, anxietyWeight, hands) {
    const w = this.width || 1000;
    const h = this.height || 700;
    const minDim = Math.min(w, h);

    this._rippleCooldown = Math.max(0, this._rippleCooldown - dt);

    if (anxietyWeight > 0.25 && this._rippleCooldown <= 0) {
      let rx = this._focusX * w;
      let ry = this._focusY * h;
      if (hands && hands.length > 0) {
        const hand = hands[(Math.random() * hands.length) | 0];
        rx = hand.x * w;
        ry = hand.y * h;
      }

      const idx = this._rippleCursor;
      this._rippleCursor = (this._rippleCursor + 1) % this._rippleMax;
      this._rpActive[idx] = 1;
      this._rpX[idx] = rx;
      this._rpY[idx] = ry;
      this._rpRadius[idx] = minDim * 0.03;
      this._rpMaxRadius[idx] = minDim * (0.48 + Math.random() * 0.36);
      this._rpSpeed[idx] = minDim * (0.48 + anxietyWeight * 0.45);
      this._rpHue[idx] = (this.hueAngle + Math.random() * 140) % 360;

      this._rippleCooldown = this.reducedMotion ? 0.65 : Math.max(0.16, 0.42 - anxietyWeight * 0.22);
    }

    for (let i = 0; i < this._rippleMax; i++) {
      if (!this._rpActive[i]) continue;
      this._rpRadius[i] += this._rpSpeed[i] * dt;
      if (this._rpRadius[i] >= this._rpMaxRadius[i]) {
        this._rpActive[i] = 0;
      }
    }
  }

  _updateDust(dt, groundingWeight) {
    const w = this.width || 1000;
    const h = this.height || 700;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const maxR = Math.hypot(w, h) * 0.52;

    if (this.params.dustRate > 1 && groundingWeight > 0.12) {
      this._dustAccum += this.params.dustRate * dt;
      const toSpawn = Math.min(6, Math.floor(this._dustAccum));
      this._dustAccum -= toSpawn;

      for (let n = 0; n < toSpawn; n++) {
        const idx = this._dustCursor;
        this._dustCursor = (this._dustCursor + 1) % this._dustMax;

        const ang = Math.random() * Math.PI * 2;
        const rad = maxR * (0.35 + Math.random() * 0.65);
        this._duActive[idx] = 1;
        this._duX[idx] = cx + Math.cos(ang) * rad;
        this._duY[idx] = cy + Math.sin(ang) * rad;
        this._duVx[idx] = (Math.random() - 0.5) * 8;
        this._duVy[idx] = (Math.random() - 0.5) * 8;
        this._duMaxLife[idx] = 2.6 + Math.random() * 2.8;
        this._duLife[idx] = this._duMaxLife[idx];
        this._duSize[idx] = 1.4 + Math.random() * 2.8;
        this._duPhase[idx] = Math.random() * Math.PI * 2;
      }
    }

    // Gently pull dust motes inward toward the glowing amber center
    for (let i = 0; i < this._dustMax; i++) {
      if (!this._duActive[i]) continue;
      this._duLife[i] -= dt;
      if (this._duLife[i] <= 0) {
        this._duActive[i] = 0;
        continue;
      }
      const dx = cx - this._duX[i];
      const dy = cy - this._duY[i];
      const d = Math.hypot(dx, dy) + 1;
      // Inward drift + whisper of tangential swirl
      const pull = 28 + 38 * groundingWeight;
      const tx = -dy / d;
      const ty = dx / d;
      const swirl = Math.sin(this.time * 0.9 + this._duPhase[i]) * 14;
      this._duX[i] += ((dx / d) * pull + tx * swirl + this._duVx[i]) * dt;
      this._duY[i] += ((dy / d) * pull + ty * swirl + this._duVy[i]) * dt;

      if (d < 18) this._duActive[i] = 0;
    }
  }

  /**
   * Renders the full aura onto its offscreen canvas and blits it onto stageCtx.
   */
  draw(stageCtx, weights) {
    if (this.width === 0 || this.height === 0) return;

    this._renderOffscreen(weights);
    stageCtx.drawImage(this.canvas, 0, 0, this.width, this.height);
  }

  _renderOffscreen(weights) {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    const minDim = Math.min(w, h);
    const p = this.params;
    const rgb = this._rgb;

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // Optional vibrating shake during tension/anger
    if (p.shake > 0.05) {
      const mag = p.shake * (minDim / 800);
      const sx = Math.sin(this.time * 53.7) * mag + Math.cos(this.time * 79.3) * mag * 0.5;
      const sy = Math.cos(this.time * 61.1) * mag + Math.sin(this.time * 87.9) * mag * 0.5;
      ctx.translate(sx, sy);
    }

    // 1. Base color field wash (deepest palette stop, slightly darkened by contrast)
    const darkScale = 1 - p.contrast * 0.34;
    ctx.fillStyle = rgbaStr(rgb[0] * darkScale, rgb[1] * darkScale, rgb[2] * darkScale, 1);
    ctx.fillRect(-16, -16, w + 32, h + 32);

    // 2. Drifting background radial watercolor blobs (driven by simplex noise)
    const bc = CONFIG.aura.blobCount;
    const gather = p.gather;
    for (let i = 0; i < bc; i++) {
      const sx = this._bgSeed[i * 4];
      const sy = this._bgSeed[i * 4 + 1];
      const radFactor = this._bgSeed[i * 4 + 2];
      const slot = this._bgSeed[i * 4 + 3] | 0; // 1..3
      const o = slot * 3;

      const nx = this.noise.noise2(sx + this.driftTime * 0.16, sy * 0.37);
      const ny = this.noise.noise2(sy * 0.41, sx + this.driftTime * 0.14);

      // Grounding gently gathers the background blooms closer to center
      const spread = 0.42 * (1 - gather * 0.58);
      const bx = w * (0.5 + nx * spread);
      const by = h * (0.5 + ny * spread);
      const br = Math.max(w, h) * radFactor * (1.05 - gather * 0.15);

      const grad = ctx.createRadialGradient(bx, by, 0, bx, by, br);
      grad.addColorStop(0, rgbaStr(rgb[o], rgb[o + 1], rgb[o + 2], 0.46));
      grad.addColorStop(0.5, rgbaStr(rgb[o], rgb[o + 1], rgb[o + 2], 0.20));
      grad.addColorStop(1, rgbaStr(rgb[o], rgb[o + 1], rgb[o + 2], 0));

      ctx.globalCompositeOperation = i % 2 === 0 ? "screen" : "source-over";
      ctx.fillStyle = grad;
      ctx.fillRect(bx - br, by - br, br * 2, br * 2);
    }

    ctx.globalCompositeOperation = "source-over";

    // 3. Radiating anxiety ripples (behind/around the central blob)
    this._drawRipples(ctx);

    // 4. Warm core ember bloom (glows strongly in grounding, soft aura halo in calm)
    const cx = w * this._focusX;
    const cy = h * this._focusY;
    const breath = Math.sin(this.breathPhase);
    const haloR = minDim * (0.42 + p.coreGlow * 0.24 + breath * 0.03);
    const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, haloR);
    halo.addColorStop(0, rgbaStr(rgb[9], rgb[10], rgb[11], 0.20 + p.coreGlow * 0.34));
    halo.addColorStop(0.45, rgbaStr(rgb[6], rgb[7], rgb[8], 0.12 + p.coreGlow * 0.18));
    halo.addColorStop(1, rgbaStr(rgb[3], rgb[4], rgb[5], 0));
    ctx.globalCompositeOperation = "screen";
    ctx.fillStyle = halo;
    ctx.fillRect(cx - haloR, cy - haloR, haloR * 2, haloR * 2);

    // 5. Central organic watercolor blob (3 layered translucent washes without clipping to white)
    const baseR = minDim * p.scale * (1 + breath * (0.065 + weights.tension * 0.045));
    this._drawOrganicBlobLayer(ctx, cx, cy, baseR * 1.20, 0.0, 0.52, 1, "source-over");
    this._drawOrganicBlobLayer(ctx, cx, cy, baseR * 0.98, 1.7, 0.44, 2, "screen");
    this._drawOrganicBlobLayer(ctx, cx, cy, baseR * 0.72, 3.4, 0.34, 3, "screen");

    // 6. Grounding dust motes drifting inward
    this._drawDust(ctx, weights.grounding);

    // 7. Anxiety / excitement sparks
    this._drawSparks(ctx);

    // 8. Soft vignette (warm deep framing, strongest on grounding/tension)
    ctx.globalCompositeOperation = "source-over";
    if (p.vignette > 0.02) {
      const outerR = Math.hypot(w, h) * 0.56;
      const vig = ctx.createRadialGradient(w * 0.5, h * 0.5, outerR * 0.28, w * 0.5, h * 0.5, outerR);
      vig.addColorStop(0, "rgba(20, 12, 6, 0)");
      vig.addColorStop(1, `rgba(20, 12, 6, ${(p.vignette * 0.78).toFixed(3)})`);
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, w, h);
    }

    // 9. Paper/grain texture overlay for tactile print cohesion
    if (this.grainPattern) {
      ctx.globalAlpha = CONFIG.aura.grainAlpha;
      ctx.globalCompositeOperation = "overlay";
      ctx.fillStyle = this.grainPattern;
      ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
    }

    ctx.restore();
  }

  /**
   * Draws one translucent watercolor wash layer of the central noise-deformed blob.
   * Morphs seamlessly between smooth Catmull-Rom cubic curves (calm/grounding)
   * and sharp spiky polygonal contours (tension/anger).
   */
  _drawOrganicBlobLayer(ctx, cx, cy, radius, phaseOffset, alpha, colorSlot, blendMode) {
    const n = this._vertCount;
    const p = this.params;
    const rgb = this._rgb;
    const o = colorSlot * 3;
    const minDim = Math.min(this.width, this.height);

    const freq = p.freq * 0.36;
    const amp = p.amp;
    const poly = p.poly;
    const jitterPx = p.jitter * minDim;
    const zt = this.driftTime * 0.38 + phaseOffset;

    for (let i = 0; i < n; i++) {
      const ca = this._cosTable[i];
      const sa = this._sinTable[i];

      // 3D simplex sampled on a circle in XY guarantees a seamless closed loop
      const n1 = this.noise.noise3(ca * freq + phaseOffset, sa * freq, zt);
      // Ridged high-frequency component sharpens spikes when tension/poly is high
      const n2 = 1 - Math.abs(this.noise.noise3(ca * freq * 2.2 - phaseOffset, sa * freq * 2.2, zt * 1.45));
      const spiky = (n2 * 2 - 1) * poly;
      const disp = n1 * (1 - poly * 0.45) + spiky * 0.82;

      // Optional per-frame anxiety jitter
      const jit = jitterPx > 0.1
        ? this.noise.noise2(i * 1.9 + this.time * 14, phaseOffset * 5) * jitterPx
        : 0;

      const r = Math.max(radius * 0.25, radius * (1 + disp * amp) + jit);
      this._vx[i] = cx + ca * r;
      this._vy[i] = cy + sa * r;
    }

    ctx.save();
    ctx.globalCompositeOperation = blendMode;
    ctx.beginPath();

    // Smooth Catmull-Rom → Bezier conversion with tension controlled by (1 - poly)
    // tension = 1/6 gives plush organic curves; tension → 0 gives sharp angular polygon edges!
    const smoothness = (1 - poly * 0.94) / 6;

    ctx.moveTo(this._vx[0], this._vy[0]);
    if (smoothness < 0.02) {
      // Crisp polygonal path for peak tension
      for (let i = 1; i < n; i++) {
        ctx.lineTo(this._vx[i], this._vy[i]);
      }
      ctx.closePath();
    } else {
      for (let i = 0; i < n; i++) {
        const i0 = (i - 1 + n) % n;
        const i1 = i;
        const i2 = (i + 1) % n;
        const i3 = (i + 2) % n;

        const cp1x = this._vx[i1] + (this._vx[i2] - this._vx[i0]) * smoothness;
        const cp1y = this._vy[i1] + (this._vy[i2] - this._vy[i0]) * smoothness;
        const cp2x = this._vx[i2] - (this._vx[i3] - this._vx[i1]) * smoothness;
        const cp2y = this._vy[i2] - (this._vy[i3] - this._vy[i1]) * smoothness;

        ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, this._vx[i2], this._vy[i2]);
      }
      ctx.closePath();
    }

    // Soft radial watercolor fill inside the organic shape
    const grad = ctx.createRadialGradient(
      cx - radius * 0.16, cy - radius * 0.16, radius * 0.05,
      cx, cy, radius * (1.28 + amp * 0.4)
    );
    const hiSlot = Math.min(3, colorSlot + 1) * 3;
    grad.addColorStop(0, rgbaStr(rgb[hiSlot], rgb[hiSlot + 1], rgb[hiSlot + 2], alpha));
    grad.addColorStop(0.62, rgbaStr(rgb[o], rgb[o + 1], rgb[o + 2], alpha * 0.85));
    grad.addColorStop(1, rgbaStr(rgb[o], rgb[o + 1], rgb[o + 2], alpha * 0.18));

    ctx.fillStyle = grad;
    ctx.fill();

    // Crisp rim highlight on tension for angular contrast
    if (poly > 0.25 && colorSlot === 2) {
      ctx.strokeStyle = rgbaStr(rgb[9], rgb[10], rgb[11], poly * 0.48);
      ctx.lineWidth = 1.4 + poly * 1.2;
      ctx.stroke();
    }

    ctx.restore();
  }

  _drawRipples(ctx) {
    let any = false;
    for (let i = 0; i < this._rippleMax; i++) {
      if (this._rpActive[i]) { any = true; break; }
    }
    if (!any) return;

    ctx.save();
    ctx.globalCompositeOperation = "screen";
    for (let i = 0; i < this._rippleMax; i++) {
      if (!this._rpActive[i]) continue;
      const t = this._rpRadius[i] / this._rpMaxRadius[i];
      const alpha = (1 - t) * (1 - t) * 0.55;
      if (alpha < 0.01) continue;

      ctx.beginPath();
      ctx.arc(this._rpX[i], this._rpY[i], this._rpRadius[i], 0, Math.PI * 2);
      ctx.strokeStyle = `hsla(${this._rpHue[i] | 0}, 95%, 72%, ${alpha.toFixed(3)})`;
      ctx.lineWidth = 1.5 + (1 - t) * 3.5;
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawSparks(ctx) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < this._sparkMax; i++) {
      if (!this._spActive[i]) continue;
      const lifeRatio = this._spLife[i] / this._spMaxLife[i];
      const alpha = Math.min(1, lifeRatio * 1.6);
      const col = SPARK_PALETTE[this._spColor[i]];
      const x = this._spX[i];
      const y = this._spY[i];
      const sz = this._spSize[i] * (0.4 + lifeRatio * 0.8);

      // Tiny motion streak + bright spark dot
      ctx.strokeStyle = rgbaStr(col[0], col[1], col[2], alpha * 0.85);
      ctx.lineWidth = sz * 0.7;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - this._spVx[i] * 0.025, y - this._spVy[i] * 0.025);
      ctx.stroke();

      ctx.fillStyle = rgbaStr(255, 255, 255, alpha * 0.9);
      ctx.beginPath();
      ctx.arc(x, y, sz * 0.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  _drawDust(ctx, groundingWeight) {
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    const vis = Math.max(0.25, groundingWeight);
    for (let i = 0; i < this._dustMax; i++) {
      if (!this._duActive[i]) continue;
      const t = 1 - this._duLife[i] / this._duMaxLife[i];
      // Fade gently in then out like sunlit floating dust motes
      const env = Math.sin(t * Math.PI);
      const twinkle = 0.65 + 0.35 * Math.sin(this.time * 2.8 + this._duPhase[i]);
      const alpha = env * twinkle * 0.75 * vis;
      if (alpha < 0.015) continue;

      const x = this._duX[i];
      const y = this._duY[i];
      const r = this._duSize[i];

      ctx.fillStyle = `rgba(255, 224, 156, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
