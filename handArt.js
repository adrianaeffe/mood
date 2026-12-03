/* ============================================================
   Digital Mood Ring — Emotion-Reactive Aura Constellation
   & Cross-Hand Elemental Fingertip Arcs
   Concept and instructions by Adriana Fiume.

   Renders two harmonized hand-art layers:
     1. Aura Constellation (toggleable via H / hand button):
        - Smooth 60–120fps interpolated 21-point landmarks
        - Luminous palm "mood ring" halo around landmark 9
        - Emotion-styled bones, joints, fingertip beads & trails
     2. Cross-Hand Elemental Fingertip Arcs (always active when
        both hands' fingertips approach each other):
        - Calm      : silky bioluminescent aurora / water-light ribbon
        - Tension   : hot jagged crimson-orange plasma bolt + forks
        - Excitement: high-voltage cycling lightning + midpoint sparks
        - Grounding : warm amber-gold ember filament + drifting stardust
        - Also softly cleans the veil along every live energy bridge
          and exposes live arc telemetry to sound.js.

   Zero per-frame array allocations. Respects prefers-reduced-motion.
   ============================================================ */

import { CONFIG } from "./config.js";

// MediaPipe finger chains (wrist → MCP → PIP → DIP → TIP)
const FINGER_CHAINS = [
  [0, 1, 2, 3, 4],     // thumb
  [0, 5, 6, 7, 8],     // index
  [0, 9, 10, 11, 12],  // middle
  [0, 13, 14, 15, 16], // ring
  [0, 17, 18, 19, 20], // pinky
];

// Knuckle arch across the palm
const PALM_ARCH = [5, 9, 13, 17];

const FINGERTIPS = [4, 8, 12, 16, 20];
const TRAIL_LEN = 10;
const MICRO_SPARK_MAX = 72;
const ARC_SEGMENTS = 14;
const MAX_CANDIDATES = 25; // 5 fingertips × 5 fingertips

function rgba(r, g, b, a) {
  return `rgba(${r | 0},${g | 0},${b | 0},${a.toFixed(3)})`;
}

function smoothstep(e0, e1, x) {
  const t = x <= e0 ? 0 : x >= e1 ? 1 : (x - e0) / (e1 - e0);
  return t * t * (3 - 2 * t);
}

/** Deterministic lightweight hash in [-1, 1] for jittering plasma/lightning bolts. */
function hashSigned(seed) {
  const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1;
}

export class HandConstellation {
  constructor() {
    this.enabled = true;
    this.time = 0;

    // Reduced motion preference
    this.reducedMotion = false;
    if (typeof window !== "undefined" && window.matchMedia) {
      const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
      this.reducedMotion = mq.matches;
      mq.addEventListener?.("change", (e) => {
        this.reducedMotion = e.matches;
      });
    }

    // Smoothed 21-point canvas coordinates for up to 2 hands (zero allocation)
    this._hasSmooth = [false, false];
    this._sx = [new Float32Array(21), new Float32Array(21)];
    this._sy = [new Float32Array(21), new Float32Array(21)];

    // Fingertip trail ring buffers: 2 hands × 5 tips × TRAIL_LEN
    this._trX = new Float32Array(2 * 5 * TRAIL_LEN);
    this._trY = new Float32Array(2 * 5 * TRAIL_LEN);
    this._trHead = new Uint8Array(2);
    this._trCount = new Uint8Array(2);
    this._trTimer = new Float32Array(2);

    // Pre-allocated spark / ember pool shared by fingertip trails & cross-hand arcs
    this._spActive = new Uint8Array(MICRO_SPARK_MAX);
    this._spX = new Float32Array(MICRO_SPARK_MAX);
    this._spY = new Float32Array(MICRO_SPARK_MAX);
    this._spVx = new Float32Array(MICRO_SPARK_MAX);
    this._spVy = new Float32Array(MICRO_SPARK_MAX);
    this._spLife = new Float32Array(MICRO_SPARK_MAX);
    this._spMax = new Float32Array(MICRO_SPARK_MAX);
    this._spR = new Uint8Array(MICRO_SPARK_MAX);
    this._spG = new Uint8Array(MICRO_SPARK_MAX);
    this._spB = new Uint8Array(MICRO_SPARK_MAX);
    this._spSize = new Float32Array(MICRO_SPARK_MAX);
    this._spCur = 0;
    this._spAccum = 0;
    this._arcSparkAccum = 0;

    // Pre-allocated cross-hand fingertip arc matching buffers (zero per-frame alloc)
    this._candA = new Uint8Array(MAX_CANDIDATES);
    this._candB = new Uint8Array(MAX_CANDIDATES);
    this._candD = new Float32Array(MAX_CANDIDATES);
    this._usedA = new Uint8Array(5);
    this._usedB = new Uint8Array(5);

    const maxPairs = CONFIG.arcs.maxActivePairs;
    this._arcCount = 0;
    this._arcAx = new Float32Array(maxPairs);
    this._arcAy = new Float32Array(maxPairs);
    this._arcBx = new Float32Array(maxPairs);
    this._arcBy = new Float32Array(maxPairs);
    this._arcStr = new Float32Array(maxPairs);
    this._arcDist = new Float32Array(maxPairs);
    this._arcId = new Uint8Array(maxPairs);

    // Scratch buffers for bolt/ribbon vertices
    this._boltX = new Float32Array(ARC_SEGMENTS + 1);
    this._boltY = new Float32Array(ARC_SEGMENTS + 1);

    // Public live telemetry for sound.js & debug panel
    this.arcTelemetry = {
      count: 0,
      intensity: 0,
      ignited: false,
      panX: 0.5,
      midY: 0.5,
    };
    this._prevArcCount = 0;

    // Scratch point for veil.mapCameraPoint
    this._pt = { x: 0, y: 0 };
  }

  setEnabled(on) {
    this.enabled = Boolean(on);
  }

  _spawnParticle(x, y, vx, vy, maxLife, r, g, b, size) {
    const idx = this._spCur;
    this._spCur = (this._spCur + 1) % MICRO_SPARK_MAX;
    this._spActive[idx] = 1;
    this._spX[idx] = x;
    this._spY[idx] = y;
    this._spVx[idx] = vx;
    this._spVy[idx] = vy;
    this._spMax[idx] = maxLife;
    this._spLife[idx] = maxLife;
    this._spR[idx] = r;
    this._spG[idx] = g;
    this._spB[idx] = b;
    this._spSize[idx] = size;
  }

  /**
   * Advances smoothed landmark positions, fingertip trails, cross-hand
   * fingertip arc pairing, and micro-sparks/embers.
   */
  update(dt, slots, weights, veil, cssWidth, cssHeight, hueAngle) {
    this.time += dt;
    const smoothAlpha = 1 - Math.exp(-26 * dt);

    for (let h = 0; h < 2; h++) {
      const slot = slots[h];
      const lm = slot && slot.active ? slot.landmarks : null;

      if (!lm || lm.length < 21) {
        this._hasSmooth[h] = false;
        this._trCount[h] = 0;
        continue;
      }

      const sx = this._sx[h];
      const sy = this._sy[h];
      const wasReady = this._hasSmooth[h];
      const useCamMap = !slot.synthetic;

      for (let i = 0; i < 21; i++) {
        if (useCamMap) {
          veil.mapCameraPoint(lm[i].x, lm[i].y, this._pt);
        } else {
          this._pt.x = lm[i].x * cssWidth;
          this._pt.y = lm[i].y * cssHeight;
        }
        if (!wasReady) {
          sx[i] = this._pt.x;
          sy[i] = this._pt.y;
        } else {
          sx[i] += (this._pt.x - sx[i]) * smoothAlpha;
          sy[i] += (this._pt.y - sy[i]) * smoothAlpha;
        }
      }
      this._hasSmooth[h] = true;

      // Sample fingertip trails at ~45Hz for smooth ribbons on excitement/movement
      this._trTimer[h] += dt;
      if (!wasReady || this._trTimer[h] >= 0.022) {
        this._trTimer[h] = 0;
        const head = this._trHead[h];
        for (let f = 0; f < 5; f++) {
          const tip = FINGERTIPS[f];
          const base = (h * 5 + f) * TRAIL_LEN + head;
          this._trX[base] = sx[tip];
          this._trY[base] = sy[tip];
        }
        this._trHead[h] = (head + 1) % TRAIL_LEN;
        if (this._trCount[h] < TRAIL_LEN) this._trCount[h]++;
      }

      // Emit fingertip micro-sparks when excited
      if (this.enabled && !this.reducedMotion && weights.anxiety > 0.22) {
        this._spAccum += dt * (24 + weights.anxiety * 48);
        while (this._spAccum >= 1) {
          this._spAccum -= 1;
          const tip = FINGERTIPS[(Math.random() * 5) | 0];
          const ang = Math.random() * Math.PI * 2;
          const spd = 28 + Math.random() * 75;
          const hDeg = (hueAngle + Math.random() * 140) % 360;
          const [r, g, b] = this._hslToRgbQuick(hDeg);
          this._spawnParticle(
            sx[tip], sy[tip],
            Math.cos(ang) * spd, Math.sin(ang) * spd,
            0.22 + Math.random() * 0.28,
            r, g, b, 1.5 + Math.random() * 1.4
          );
        }
      }
    }

    // Update cross-hand fingertip pairings (Hand 0 fingertips ↔ Hand 1 fingertips)
    this._updateCrossHandArcs(dt, weights, cssWidth, cssHeight, hueAngle);

    // Integrate active sparks & ember particles
    const drag = Math.exp(-4.2 * dt);
    for (let i = 0; i < MICRO_SPARK_MAX; i++) {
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

  /**
   * Computes greedy 1-to-1 closest cross-hand fingertip pairs within range,
   * emits elemental midpoint sparks/embers, and updates audio/debug telemetry.
   */
  _updateCrossHandArcs(dt, weights, cssWidth, cssHeight, hueAngle) {
    this._arcCount = 0;

    if (!this._hasSmooth[0] || !this._hasSmooth[1]) {
      this._prevArcCount = 0;
      this.arcTelemetry.count = 0;
      this.arcTelemetry.intensity = 0;
      this.arcTelemetry.ignited = false;
      return;
    }

    const ax = this._sx[0], ay = this._sy[0];
    const bx = this._sx[1], by = this._sy[1];
    const minDim = Math.min(cssWidth || 800, cssHeight || 600);
    const maxDist = Math.min(CONFIG.arcs.maxDistPx, Math.max(150, minDim * 0.34));
    const maxDistSq = maxDist * maxDist;

    // Collect candidate cross-hand fingertip pairs within threshold
    let candCount = 0;
    for (let fa = 0; fa < 5; fa++) {
      const ia = FINGERTIPS[fa];
      const xa = ax[ia], ya = ay[ia];
      for (let fb = 0; fb < 5; fb++) {
        const ib = FINGERTIPS[fb];
        const dx = bx[ib] - xa;
        const dy = by[ib] - ya;
        const dSq = dx * dx + dy * dy;
        if (dSq < maxDistSq) {
          this._candA[candCount] = fa;
          this._candB[candCount] = fb;
          this._candD[candCount] = Math.sqrt(dSq);
          candCount++;
        }
      }
    }

    // Greedy closest unique 1-to-1 fingertip matching (at most maxActivePairs)
    this._usedA.fill(0);
    this._usedB.fill(0);
    const maxPairs = CONFIG.arcs.maxActivePairs;
    let sumStr = 0;
    let maxStr = 0;
    let sumMidX = 0;
    let sumMidY = 0;

    for (let pick = 0; pick < maxPairs && candCount > 0; pick++) {
      let bestIdx = -1;
      let bestDist = 1e9;
      for (let c = 0; c < candCount; c++) {
        const fa = this._candA[c];
        const fb = this._candB[c];
        if (this._usedA[fa] || this._usedB[fb]) continue;
        if (this._candD[c] < bestDist) {
          bestDist = this._candD[c];
          bestIdx = c;
        }
      }
      if (bestIdx < 0) break;

      const fa = this._candA[bestIdx];
      const fb = this._candB[bestIdx];
      this._usedA[fa] = 1;
      this._usedB[fb] = 1;

      const ia = FINGERTIPS[fa];
      const ib = FINGERTIPS[fb];
      // Strength ramps smoothly from 0 at maxDist up to 1 when fingertips nearly touch
      const strength = 1 - smoothstep(0.14, 1.0, bestDist / maxDist);
      if (strength < 0.04) continue;

      const p = this._arcCount++;
      this._arcAx[p] = ax[ia];
      this._arcAy[p] = ay[ia];
      this._arcBx[p] = bx[ib];
      this._arcBy[p] = by[ib];
      this._arcStr[p] = strength;
      this._arcDist[p] = bestDist;
      this._arcId[p] = fa * 5 + fb;

      sumStr += strength;
      if (strength > maxStr) maxStr = strength;
      sumMidX += (ax[ia] + bx[ib]) * 0.5;
      sumMidY += (ay[ia] + by[ib]) * 0.5;
    }

    const count = this._arcCount;
    const ignited = count > 0 && this._prevArcCount === 0;
    this._prevArcCount = count;

    this.arcTelemetry.count = count;
    this.arcTelemetry.ignited = ignited;
    this.arcTelemetry.intensity = count > 0 ? Math.min(1, maxStr * 0.72 + (sumStr / maxPairs) * 0.45) : 0;
    if (count > 0) {
      this.arcTelemetry.panX = Math.max(0, Math.min(1, sumMidX / count / (cssWidth || 1)));
      this.arcTelemetry.midY = Math.max(0, Math.min(1, sumMidY / count / (cssHeight || 1)));
    }

    // Emit elemental midpoint particles along live arcs
    if (count > 0 && !this.reducedMotion) {
      const rate = (18 + weights.anxiety * 58 + weights.tension * 34 + weights.grounding * 22) * this.arcTelemetry.intensity;
      this._arcSparkAccum += dt * rate;
      while (this._arcSparkAccum >= 1) {
        this._arcSparkAccum -= 1;
        const p = (Math.random() * count) | 0;
        const t = 0.2 + Math.random() * 0.6;
        const px = this._arcAx[p] + (this._arcBx[p] - this._arcAx[p]) * t;
        const py = this._arcAy[p] + (this._arcBy[p] - this._arcAy[p]) * t;
        const ang = Math.random() * Math.PI * 2;

        if (weights.anxiety >= weights.tension && weights.anxiety >= weights.grounding && weights.anxiety > 0.28) {
          // Electric snapping spark off the lightning midpoint
          const spd = 65 + Math.random() * 145;
          const [r, g, b] = this._hslToRgbQuick((hueAngle + Math.random() * 160) % 360);
          this._spawnParticle(px, py, Math.cos(ang) * spd, Math.sin(ang) * spd, 0.2 + Math.random() * 0.24, r, g, b, 1.8 + Math.random() * 1.4);
        } else if (weights.tension > 0.32) {
          // Hot plasma cinders snapping sharply
          const spd = 45 + Math.random() * 105;
          this._spawnParticle(px, py, Math.cos(ang) * spd, Math.sin(ang) * spd, 0.22 + Math.random() * 0.24, 255, 148, 56, 1.7 + Math.random() * 1.3);
        } else if (weights.grounding > 0.30) {
          // Warm golden stardust rising lazily like embers
          const spd = 12 + Math.random() * 26;
          this._spawnParticle(px, py, Math.cos(ang) * spd * 0.6, -Math.abs(Math.sin(ang)) * spd - 10, 0.55 + Math.random() * 0.55, 255, 224, 146, 1.5 + Math.random() * 1.6);
        } else {
          // Calm bioluminescent water-light droplet drifting slowly
          const spd = 14 + Math.random() * 28;
          this._spawnParticle(px, py, Math.cos(ang) * spd, Math.sin(ang) * spd, 0.45 + Math.random() * 0.45, 168, 236, 232, 1.4 + Math.random() * 1.5);
        }
      }
    }
  }

  /**
   * Extra #1: Softly cleans the veil along every live cross-hand fingertip arc
   * so energy bridges burn an aura portal straight through the paper or camera veil.
   */
  eraseVeilAlongArcs(veil, dt) {
    if (this._arcCount === 0) return;
    const baseR = CONFIG.arcs.veilEraseRadius;
    const baseStr = CONFIG.arcs.veilEraseStrength * dt * 60;

    for (let p = 0; p < this._arcCount; p++) {
      const s = this._arcStr[p];
      if (s < 0.08) continue;
      veil.eraseStroke(
        this._arcAx[p],
        this._arcAy[p],
        this._arcBx[p],
        this._arcBy[p],
        baseR * (0.62 + 0.55 * s),
        baseStr * s
      );
    }
  }

  /**
   * Renders the emotion-reactive constellation (when enabled) AND live
   * cross-hand elemental fingertip arcs over the stage canvas.
   */
  draw(ctx, slots, weights, aura, veil, cssWidth, cssHeight) {
    const rgb = aura.getPaletteRgb();
    const breathPhase = aura.breathPhase;
    const hueAngle = aura.hueAngle;
    const onCamera = veil.isCameraActive();

    const wc = weights.calm;
    const wt = weights.tension;
    const wa = weights.anxiety;
    const wg = weights.grounding;

    const gain = onCamera ? 1.18 : 0.78;
    const lineR = Math.min(255, rgb[6] * gain + (onCamera ? 24 : 0));
    const lineG = Math.min(255, rgb[7] * gain + (onCamera ? 24 : 0));
    const lineB = Math.min(255, rgb[8] * gain + (onCamera ? 24 : 0));

    const hiR = Math.min(255, rgb[9] * (onCamera ? 1.08 : 0.92) + (onCamera ? 20 : 0));
    const hiG = Math.min(255, rgb[10] * (onCamera ? 1.08 : 0.92) + (onCamera ? 20 : 0));
    const hiB = Math.min(255, rgb[11] * (onCamera ? 1.08 : 0.92) + (onCamera ? 20 : 0));

    const deepR = rgb[0];
    const deepG = rgb[1];
    const deepB = rgb[2];

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Draw active sparks / embers (from fingertips & cross-hand arcs)
    this._drawMicroSparks(ctx);

    let drawnWebcamHands = 0;

    if (this.enabled) {
      for (let h = 0; h < 2; h++) {
        const slot = slots[h];
        if (!slot || !slot.active) continue;

        // Mouse fallback (no 21 landmarks): draw a delicate floating palm mood ring
        if (!this._hasSmooth[h]) {
          const mx = slot.x * cssWidth;
          const my = slot.y * cssHeight;
          this._drawPalmMoodRing(
            ctx, mx, my, Math.max(18, slot.brushRadius * 0.24),
            weights, breathPhase, hueAngle, lineR, lineG, lineB, hiR, hiG, hiB, onCamera
          );
          continue;
        }

        drawnWebcamHands++;
        const sx = this._sx[h];
        const sy = this._sy[h];
        const palmX = sx[9];
        const palmY = sy[9];
        const palmSpan = Math.max(22, Math.hypot(sx[9] - sx[0], sy[9] - sy[0]));

        // 1. Excitement fingertip comet trails
        if (wa > 0.14 && this._trCount[h] > 2) {
          this._drawFingertipTrails(ctx, h, wa, hueAngle);
        }

        // 2. Palm "Digital Mood Ring" halo centered at landmark 9
        this._drawPalmMoodRing(
          ctx, palmX, palmY, palmSpan * 0.42,
          weights, breathPhase, hueAngle, lineR, lineG, lineB, hiR, hiG, hiB, onCamera
        );

        // 3. Soft under-glow pass for luminous readability over both video & paper
        ctx.save();
        ctx.shadowColor = rgba(hiR, hiG, hiB, onCamera ? 0.72 : 0.48);
        ctx.shadowBlur = onCamera ? 11 : 7;

        const jitterAmt = this.reducedMotion ? 0 : wt * 3.4 + wa * 1.4;

        // Knuckle arch (5-9-13-17)
        ctx.beginPath();
        ctx.strokeStyle = rgba(lineR, lineG, lineB, onCamera ? 0.62 : 0.46);
        ctx.lineWidth = 1.05;
        for (let k = 0; k < PALM_ARCH.length; k++) {
          const idx = PALM_ARCH[k];
          if (k === 0) ctx.moveTo(sx[idx], sy[idx]);
          else ctx.lineTo(sx[idx], sy[idx]);
        }
        ctx.stroke();

        // 5 finger chains
        for (let f = 0; f < 5; f++) {
          const chain = FINGER_CHAINS[f];
          ctx.beginPath();

          if (wa > 0.35) {
            const fh = (hueAngle + f * 34) % 360;
            ctx.strokeStyle = `hsla(${fh | 0}, 92%, ${onCamera ? 72 : 52}%, ${(0.62 + wa * 0.3).toFixed(3)})`;
          } else {
            ctx.strokeStyle = rgba(lineR, lineG, lineB, onCamera ? 0.82 : 0.68);
          }
          ctx.lineWidth = 1.25 + wg * 0.35;

          ctx.moveTo(sx[chain[0]], sy[chain[0]]);

          if (wt > 0.35) {
            for (let j = 1; j < chain.length; j++) {
              const pIdx = chain[j - 1];
              const cIdx = chain[j];
              const mx = (sx[pIdx] + sx[cIdx]) * 0.5;
              const my = (sy[pIdx] + sy[cIdx]) * 0.5;
              const dx = sx[cIdx] - sx[pIdx];
              const dy = sy[cIdx] - sy[pIdx];
              const len = Math.hypot(dx, dy) || 1;
              const jig = Math.sin(this.time * 42 + f * 3.1 + j * 5.7) * jitterAmt;
              ctx.lineTo(mx + (-dy / len) * jig, my + (dx / len) * jig);
              ctx.lineTo(sx[cIdx], sy[cIdx]);
            }
          } else {
            for (let j = 1; j < chain.length - 1; j++) {
              const cx = sx[chain[j]];
              const cy = sy[chain[j]];
              const nx = (cx + sx[chain[j + 1]]) * 0.5;
              const ny = (cy + sy[chain[j + 1]]) * 0.5;
              ctx.quadraticCurveTo(cx, cy, nx, ny);
            }
            const last = chain[chain.length - 1];
            ctx.lineTo(sx[last], sy[last]);
          }
          ctx.stroke();
        }

        // 4. Joint beads
        const breath = Math.sin(breathPhase);
        for (let i = 0; i < 21; i++) {
          const isTip = i === 4 || i === 8 || i === 12 || i === 16 || i === 20;
          const isWrist = i === 0;
          const isPalm = i === 9;
          const jx = sx[i];
          const jy = sy[i];

          if (isTip) {
            const beadR = 3.2 + wg * 1.1 + breath * (0.65 * wc + 0.45 * wg);
            const haloR = beadR * (2.25 + wc * 0.75 + wg * 0.6 + breath * 0.35);

            const grad = ctx.createRadialGradient(jx, jy, 0, jx, jy, haloR * 1.35);
            if (wa > 0.35) {
              const th = (hueAngle + i * 23) % 360;
              grad.addColorStop(0, `hsla(${th | 0}, 98%, 78%, 0.75)`);
              grad.addColorStop(1, `hsla(${th | 0}, 98%, 70%, 0)`);
            } else {
              grad.addColorStop(0, rgba(hiR, hiG, hiB, 0.65));
              grad.addColorStop(1, rgba(hiR, hiG, hiB, 0));
            }
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(jx, jy, haloR * 1.35, 0, Math.PI * 2);
            ctx.fill();

            ctx.strokeStyle = rgba(hiR, hiG, hiB, onCamera ? 0.78 : 0.62);
            ctx.lineWidth = 0.9;
            ctx.beginPath();
            ctx.arc(jx, jy, haloR * 0.72, 0, Math.PI * 2);
            ctx.stroke();

            if (wg > 0.45) {
              this._drawStarGlint(ctx, jx, jy, beadR * 1.9, rgba(255, 240, 196, 0.92));
            }
            ctx.fillStyle = onCamera ? "rgba(255,252,244,0.95)" : rgba(deepR, deepG, deepB, 0.85);
            ctx.beginPath();
            ctx.arc(jx, jy, beadR * 0.72, 0, Math.PI * 2);
            ctx.fill();
          } else if (wt > 0.35) {
            const d = isPalm || isWrist ? 4.4 : 2.9;
            ctx.fillStyle = rgba(hiR, hiG, hiB, 0.9);
            ctx.beginPath();
            ctx.moveTo(jx, jy - d);
            ctx.lineTo(jx + d, jy);
            ctx.lineTo(jx, jy + d);
            ctx.lineTo(jx - d, jy);
            ctx.closePath();
            ctx.fill();
          } else {
            const r = isWrist ? 3.2 : isPalm ? 3.4 : 2.0;
            ctx.fillStyle = rgba(hiR, hiG, hiB, onCamera ? 0.9 : 0.8);
            ctx.beginPath();
            ctx.arc(jx, jy, r, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        ctx.restore();
      }

      // Warm suspended palm-to-palm ember glow when cupping two hands
      if (drawnWebcamHands === 2) {
        this._drawPalmEmberGlow(ctx, weights, breathPhase);
      }
    }

    // 5. Cross-Hand Elemental Fingertip Arcs (active whenever two hands' fingertips approach!)
    if (this._arcCount > 0) {
      this._drawCrossHandElementalArcs(ctx, weights, rgb, breathPhase, hueAngle, onCamera);
    }

    ctx.restore();
  }

  /**
   * Renders Mood-Driven Elemental Arcs between nearby cross-hand fingertips:
   *   - Calm      : silky bioluminescent aurora / water-light double ribbon
   *   - Tension   : hot jagged crimson-orange plasma bolt with sharp micro-forks
   *   - Excitement: high-voltage crackling lightning cycling vivid hues
   *   - Grounding : warm golden ember filament + radiant stardust beads
   */
  _drawCrossHandElementalArcs(ctx, weights, rgb, breathPhase, hueAngle, onCamera) {
    const wc = weights.calm;
    const wt = weights.tension;
    const wa = weights.anxiety;
    const wg = weights.grounding;

    // Pick dominant elemental mode while letting palette colors blend smoothly
    let mode = "calm";
    let best = wc;
    if (wt > best) { best = wt; mode = "tension"; }
    if (wa > best) { best = wa; mode = "anxiety"; }
    if (wg > best) { best = wg; mode = "grounding"; }

    const midR = rgb[6], midG = rgb[7], midB = rgb[8];
    const hiR = rgb[9], hiG = rgb[10], hiB = rgb[11];

    // Quantized flicker tick for crisp electric/plasma step changes (~24Hz, slowed if reduced motion)
    const tickRate = this.reducedMotion ? 5 : mode === "anxiety" ? 28 : 22;
    const flickerTick = Math.floor(this.time * tickRate);

    ctx.save();

    for (let p = 0; p < this._arcCount; p++) {
      const x0 = this._arcAx[p];
      const y0 = this._arcAy[p];
      const x1 = this._arcBx[p];
      const y1 = this._arcBy[p];
      const s = this._arcStr[p];
      const dist = Math.max(8, this._arcDist[p]);
      const id = this._arcId[p];

      const dx = x1 - x0;
      const dy = y1 - y0;
      const nx = -dy / dist;
      const ny = dx / dist;

      // Contact glow flares at both fingertips
      this._drawContactFlare(ctx, x0, y0, s, mode, hiR, hiG, hiB, hueAngle + id * 19, onCamera);
      this._drawContactFlare(ctx, x1, y1, s, mode, hiR, hiG, hiB, hueAngle + id * 19 + 45, onCamera);

      if (mode === "anxiety") {
        // HIGH-VOLTAGE ELECTRIC LIGHTNING (cycling cyan/magenta/yellow + hot white core)
        const boltHue = (hueAngle + id * 37 + flickerTick * 9) % 360;
        const amp = Math.min(34, dist * 0.22) * (this.reducedMotion ? 0.35 : 0.75 + 0.45 * s);

        this._buildJaggedBolt(x0, y0, dx, dy, nx, ny, amp, flickerTick * 13.7 + id * 7.3);

        // Outer electric bloom
        ctx.save();
        ctx.shadowColor = `hsla(${boltHue | 0}, 100%, 66%, ${(0.85 * s).toFixed(3)})`;
        ctx.shadowBlur = 16;
        ctx.strokeStyle = `hsla(${boltHue | 0}, 100%, 68%, ${(0.72 * s).toFixed(3)})`;
        ctx.lineWidth = 3.2 + 2.4 * s;
        this._strokeBolt(ctx);

        // Hot white electric core
        ctx.shadowBlur = 6;
        ctx.strokeStyle = `rgba(255, 255, 255, ${(0.95 * s).toFixed(3)})`;
        ctx.lineWidth = 1.15 + 0.9 * s;
        this._strokeBolt(ctx);

        // Secondary dancing thinner arc in complementary neon hue
        const secHue = (boltHue + 135) % 360;
        this._buildJaggedBolt(x0, y0, dx, dy, nx, ny, amp * 1.25, flickerTick * 29.1 + id * 17.9 + 5.1);
        ctx.shadowBlur = 8;
        ctx.strokeStyle = `hsla(${secHue | 0}, 100%, 72%, ${(0.55 * s).toFixed(3)})`;
        ctx.lineWidth = 1.0 + 0.6 * s;
        this._strokeBolt(ctx);
        ctx.restore();
      } else if (mode === "tension") {
        // HOT CRIMSON-ORANGE PLASMA BOLT + SHARP FORKS
        const amp = Math.min(28, dist * 0.19) * (this.reducedMotion ? 0.35 : 0.8 + 0.35 * s);
        this._buildJaggedBolt(x0, y0, dx, dy, nx, ny, amp, flickerTick * 11.3 + id * 5.9);

        ctx.save();
        ctx.shadowColor = rgba(midR, midG, midB, 0.9 * s);
        ctx.shadowBlur = 15;
        ctx.strokeStyle = rgba(midR, midG, midB, 0.82 * s);
        ctx.lineWidth = 3.8 + 2.6 * s;
        this._strokeBolt(ctx);

        // Bright molten orange-gold plasma heart
        ctx.shadowBlur = 6;
        ctx.strokeStyle = rgba(hiR, hiG, hiB, 0.92 * s);
        ctx.lineWidth = 1.7 + 1.0 * s;
        this._strokeBolt(ctx);

        // Incandescent white-peach filament
        ctx.strokeStyle = `rgba(255, 244, 224, ${(0.88 * s).toFixed(3)})`;
        ctx.lineWidth = 0.9 + 0.5 * s;
        this._strokeBolt(ctx);

        // 1–2 jagged branching plasma micro-forks shooting off the middle segments
        const forkIdx = 5 + ((flickerTick + id) % 5);
        const fx0 = this._boltX[forkIdx];
        const fy0 = this._boltY[forkIdx];
        const fDir = hashSigned(flickerTick * 3.1 + id) >= 0 ? 1 : -1;
        const fLen = Math.min(36, dist * 0.28) * s;
        const fx1 = fx0 + (nx * fDir * 0.78 + (dx / dist) * 0.32) * fLen * 0.55;
        const fy1 = fy0 + (ny * fDir * 0.78 + (dy / dist) * 0.32) * fLen * 0.55;
        const fx2 = fx1 + (nx * fDir * 0.65 - (dx / dist) * 0.25) * fLen * 0.52;
        const fy2 = fy1 + (ny * fDir * 0.65 - (dy / dist) * 0.25) * fLen * 0.52;

        ctx.strokeStyle = rgba(hiR, hiG, hiB, 0.78 * s);
        ctx.lineWidth = 1.2 * s;
        ctx.beginPath();
        ctx.moveTo(fx0, fy0);
        ctx.lineTo(fx1, fy1);
        ctx.lineTo(fx2, fy2);
        ctx.stroke();
        ctx.restore();
      } else if (mode === "grounding") {
        // WARM GOLDEN EMBER FILAMENT + STARDUST BEADS
        const sway = (this.reducedMotion ? 4 : 10 + 6 * Math.sin(breathPhase + id)) * s;
        const midX = (x0 + x1) * 0.5;
        const midY = (y0 + y1) * 0.5;

        ctx.save();
        ctx.shadowColor = rgba(hiR, hiG, hiB, 0.85 * s);
        ctx.shadowBlur = 14;

        // Soft warm amber ribbon glow
        ctx.strokeStyle = rgba(midR, midG, midB, 0.52 * s);
        ctx.lineWidth = 5.5 * s;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.quadraticCurveTo(midX + nx * sway, midY + ny * sway, x1, y1);
        ctx.stroke();

        // Twin braided candlelight silk strands
        ctx.strokeStyle = rgba(hiR, hiG, hiB, 0.92 * s);
        ctx.lineWidth = 1.55 * s;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.quadraticCurveTo(midX + nx * sway, midY + ny * sway, x1, y1);
        ctx.stroke();

        ctx.strokeStyle = `rgba(255, 246, 214, ${(0.72 * s).toFixed(3)})`;
        ctx.lineWidth = 0.95 * s;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.quadraticCurveTo(midX - nx * sway * 0.65, midY - ny * sway * 0.65, x1, y1);
        ctx.stroke();

        // 3 gentle stardust beads gliding along the golden filament
        for (let b = 0; b < 3; b++) {
          const u = ((this.time * (0.22 + b * 0.06) + b * 0.33 + id * 0.17) % 1);
          const inv = 1 - u;
          const cpx = midX + nx * sway;
          const cpy = midY + ny * sway;
          const bx = inv * inv * x0 + 2 * inv * u * cpx + u * u * x1;
          const by = inv * inv * y0 + 2 * inv * u * cpy + u * u * y1;
          const br = (1.6 + Math.sin(u * Math.PI) * 1.8) * s;
          ctx.fillStyle = `rgba(255, 248, 224, ${(0.9 * s).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(bx, by, br, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      } else {
        // CALM: BIOLUMINESCENT AURORA / WATER-LIGHT RIBBON
        const waveAmp = Math.min(24, dist * 0.14) * s;
        const speed = this.reducedMotion ? 1.0 : 3.2;

        ctx.save();
        ctx.shadowColor = rgba(hiR, hiG, hiB, (onCamera ? 0.85 : 0.72) * s);
        ctx.shadowBlur = 14;

        // Primary flowing aurora ribbon
        this._buildSmoothWave(x0, y0, dx, dy, nx, ny, waveAmp, this.time * speed + id * 1.3, 1.0);
        ctx.strokeStyle = rgba(midR, midG, midB, 0.44 * s);
        ctx.lineWidth = 6.5 * s;
        this._strokeSmoothWave(ctx);

        ctx.strokeStyle = rgba(hiR, hiG, hiB, 0.86 * s);
        ctx.lineWidth = 1.9 * s;
        this._strokeSmoothWave(ctx);

        // Counter-phase gossamer filament
        this._buildSmoothWave(x0, y0, dx, dy, nx, ny, -waveAmp * 0.65, this.time * (speed * 0.78) + id * 2.1 + 1.4, 1.6);
        ctx.strokeStyle = `rgba(224, 252, 250, ${(0.76 * s).toFixed(3)})`;
        ctx.lineWidth = 1.05 * s;
        this._strokeSmoothWave(ctx);

        // 2 luminous seafoam droplets drifting smoothly along the wave
        for (let d = 0; d < 2; d++) {
          const u = ((this.time * (0.28 + d * 0.09) + d * 0.5 + id * 0.13) % 1);
          const idxF = u * ARC_SEGMENTS;
          const i0 = Math.min(ARC_SEGMENTS - 1, idxF | 0);
          const frac = idxF - i0;
          const px = this._boltX[i0] + (this._boltX[i0 + 1] - this._boltX[i0]) * frac;
          const py = this._boltY[i0] + (this._boltY[i0 + 1] - this._boltY[i0]) * frac;
          ctx.fillStyle = `rgba(232, 255, 252, ${(0.88 * s).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(px, py, (1.4 + Math.sin(u * Math.PI) * 1.6) * s, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    ctx.restore();
  }

  _buildJaggedBolt(x0, y0, dx, dy, nx, ny, amp, seedBase) {
    const segs = ARC_SEGMENTS;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      // Pin exact endpoints (t=0 and t=1), peak jaggedness in the middle
      const env = Math.sin(t * Math.PI);
      const offset = i === 0 || i === segs ? 0 : hashSigned(seedBase + i * 3.71) * amp * env;
      this._boltX[i] = x0 + dx * t + nx * offset;
      this._boltY[i] = y0 + dy * t + ny * offset;
    }
  }

  _strokeBolt(ctx) {
    ctx.beginPath();
    ctx.moveTo(this._boltX[0], this._boltY[0]);
    for (let i = 1; i <= ARC_SEGMENTS; i++) {
      ctx.lineTo(this._boltX[i], this._boltY[i]);
    }
    ctx.stroke();
  }

  _buildSmoothWave(x0, y0, dx, dy, nx, ny, amp, phase, cycles) {
    const segs = ARC_SEGMENTS;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const env = Math.sin(t * Math.PI);
      const wave = Math.sin(t * Math.PI * 2 * cycles - phase) * amp * env;
      this._boltX[i] = x0 + dx * t + nx * wave;
      this._boltY[i] = y0 + dy * t + ny * wave;
    }
  }

  _strokeSmoothWave(ctx) {
    ctx.beginPath();
    ctx.moveTo(this._boltX[0], this._boltY[0]);
    for (let i = 1; i < ARC_SEGMENTS; i++) {
      const mx = (this._boltX[i] + this._boltX[i + 1]) * 0.5;
      const my = (this._boltY[i] + this._boltY[i + 1]) * 0.5;
      ctx.quadraticCurveTo(this._boltX[i], this._boltY[i], mx, my);
    }
    ctx.lineTo(this._boltX[ARC_SEGMENTS], this._boltY[ARC_SEGMENTS]);
    ctx.stroke();
  }

  _drawContactFlare(ctx, x, y, strength, mode, hr, hg, hb, hueDeg, onCamera) {
    const r = (10 + 18 * strength) * (onCamera ? 1.12 : 1.0);
    const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
    if (mode === "anxiety") {
      grad.addColorStop(0, `rgba(255, 255, 255, ${(0.95 * strength).toFixed(3)})`);
      grad.addColorStop(0.35, `hsla(${hueDeg | 0}, 100%, 72%, ${(0.75 * strength).toFixed(3)})`);
      grad.addColorStop(1, `hsla(${hueDeg | 0}, 100%, 65%, 0)`);
    } else {
      grad.addColorStop(0, `rgba(255, 252, 245, ${(0.9 * strength).toFixed(3)})`);
      grad.addColorStop(0.38, rgba(hr, hg, hb, 0.72 * strength));
      grad.addColorStop(1, rgba(hr, hg, hb, 0));
    }
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  _drawPalmMoodRing(ctx, cx, cy, baseR, weights, breathPhase, hueAngle, lr, lg, lb, hr, hg, hb, onCamera) {
    const wc = weights.calm;
    const wt = weights.tension;
    const wa = weights.anxiety;
    const wg = weights.grounding;
    const breath = Math.sin(breathPhase);

    const r = Math.max(14, baseR * (1 - wt * 0.24 + breath * (0.08 + wt * 0.05)));

    ctx.save();
    const glow = ctx.createRadialGradient(cx, cy, r * 0.15, cx, cy, r * 1.45);
    glow.addColorStop(0, rgba(hr, hg, hb, 0.16 + wg * 0.22));
    glow.addColorStop(0.65, rgba(lr, lg, lb, 0.08 + wg * 0.1));
    glow.addColorStop(1, rgba(lr, lg, lb, 0));
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.45, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = rgba(hr, hg, hb, onCamera ? 0.82 : 0.68);
    ctx.lineWidth = 1.25 + wg * 0.45;

    if (wt > 0.4) {
      const sides = 10;
      const rot = this.reducedMotion ? 0 : this.time * 1.6;
      ctx.beginPath();
      for (let i = 0; i <= sides; i++) {
        const a = (i / sides) * Math.PI * 2 + rot;
        const rr = r * (i % 2 === 0 ? 1.12 : 0.86);
        const px = cx + Math.cos(a) * rr;
        const py = cy + Math.sin(a) * rr;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.stroke();
    } else if (wa > 0.35) {
      const spin = this.reducedMotion ? 0 : this.time * 2.4;
      for (let seg = 0; seg < 3; seg++) {
        const a0 = spin + (seg * Math.PI * 2) / 3;
        const sh = (hueAngle + seg * 75) % 360;
        ctx.strokeStyle = `hsla(${sh | 0}, 95%, ${onCamera ? 72 : 52}%, 0.82)`;
        ctx.beginPath();
        ctx.arc(cx, cy, r, a0, a0 + 1.25);
        ctx.stroke();
      }
    } else {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = rgba(lr, lg, lb, onCamera ? 0.45 : 0.34);
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.arc(cx, cy, r * (1.28 + breath * 0.06), 0, Math.PI * 2);
      ctx.stroke();

      const orbitA = this.reducedMotion ? 0.6 : this.time * (0.45 + wc * 0.25);
      const ox = cx + Math.cos(orbitA) * r;
      const oy = cy + Math.sin(orbitA) * r;
      ctx.fillStyle = onCamera ? "rgba(255,252,244,0.95)" : rgba(hr, hg, hb, 0.95);
      ctx.beginPath();
      ctx.arc(ox, oy, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  _drawFingertipTrails(ctx, handIdx, anxietyWeight, hueAngle) {
    const count = this._trCount[handIdx];
    const head = this._trHead[handIdx];
    ctx.save();
    for (let f = 0; f < 5; f++) {
      const base = (handIdx * 5 + f) * TRAIL_LEN;
      const fh = (hueAngle + f * 48) % 360;
      for (let k = count; k >= 2; k--) {
        const i0 = (head - k + TRAIL_LEN) % TRAIL_LEN;
        const i1 = (head - k + 1 + TRAIL_LEN) % TRAIL_LEN;
        const frac = 1 - (k - 1) / count;
        ctx.strokeStyle = `hsla(${fh | 0}, 96%, 68%, ${(frac * frac * anxietyWeight * 0.72).toFixed(3)})`;
        ctx.lineWidth = 0.8 + frac * 2.4;
        ctx.beginPath();
        ctx.moveTo(this._trX[base + i0], this._trY[base + i0]);
        ctx.lineTo(this._trX[base + i1], this._trY[base + i1]);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  _drawMicroSparks(ctx) {
    ctx.save();
    for (let i = 0; i < MICRO_SPARK_MAX; i++) {
      if (!this._spActive[i]) continue;
      const t = this._spLife[i] / this._spMax[i];
      ctx.fillStyle = rgba(this._spR[i], this._spG[i], this._spB[i], t * 0.92);
      ctx.beginPath();
      ctx.arc(this._spX[i], this._spY[i], this._spSize[i] * (0.4 + t * 0.75), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /**
   * Soft ember bloom suspended between two cupped hands during Grounding.
   */
  _drawPalmEmberGlow(ctx, weights, breathPhase) {
    if (weights.grounding < 0.22) return;
    const ax = this._sx[0], ay = this._sy[0];
    const bx = this._sx[1], by = this._sy[1];
    const palmDist = Math.hypot(ax[9] - bx[9], ay[9] - by[9]);
    const proximity = Math.max(0, 1 - palmDist / 440);
    const strength = weights.grounding * (0.45 + 0.55 * proximity);
    if (strength < 0.14) return;

    const midX = (ax[9] + bx[9]) * 0.5;
    const midY = (ay[9] + by[9]) * 0.5;
    const pulse = 0.85 + 0.15 * Math.sin(breathPhase);
    const emberR = Math.max(24, Math.min(115, palmDist * 0.42)) * pulse;

    const grad = ctx.createRadialGradient(midX, midY, 0, midX, midY, emberR);
    grad.addColorStop(0, `rgba(255, 224, 150, ${(strength * 0.44).toFixed(3)})`);
    grad.addColorStop(0.55, `rgba(245, 158, 11, ${(strength * 0.18).toFixed(3)})`);
    grad.addColorStop(1, "rgba(245, 158, 11, 0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(midX, midY, emberR, 0, Math.PI * 2);
    ctx.fill();
  }

  _drawStarGlint(ctx, x, y, r, color) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(x - r, y);
    ctx.lineTo(x + r, y);
    ctx.moveTo(x, y - r);
    ctx.lineTo(x, y + r);
    ctx.stroke();
  }

  _hslToRgbQuick(hDeg) {
    const h = (((hDeg % 360) + 360) % 360) / 60;
    const x = 1 - Math.abs((h % 2) - 1);
    let r = 0, g = 0, b = 0;
    if (h < 1)      { r = 1; g = x; }
    else if (h < 2) { r = x; g = 1; }
    else if (h < 3) { g = 1; b = x; }
    else if (h < 4) { g = x; b = 1; }
    else if (h < 5) { r = x; b = 1; }
    else            { r = 1; b = x; }
    return [(70 + r * 185) | 0, (70 + g * 185) | 0, (70 + b * 185) | 0];
  }
}
