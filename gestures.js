/* ============================================================
   Digital Mood Ring — gesture feature extraction & emotion state
   Concept and instructions by Adriana Fiume.

   Computes smoothed per-frame features from up to 2 hands (or
   from the mouse/keyboard fallback), maps them to soft emotion
   weights summing to 1, and applies hysteresis so states never
   flicker.

   States & display labels:
     calm      -> "calm"
     tension   -> "tension"
     anxiety   -> "excitement"
     grounding -> "grounding"

   Priority on conflict:
     erratic (anxiety) > fist (tension) > cupped (grounding) > calm
   ============================================================ */

import { CONFIG } from "./config.js";

export const EMOTION_KEYS = ["calm", "tension", "anxiety", "grounding"];

export const EMOTION_LABELS = {
  calm: "calm",
  tension: "tension",
  anxiety: "excitement",
  grounding: "grounding",
};

// MediaPipe hand landmark indices
const WRIST = 0;
const MIDDLE_MCP = 9;
const FINGERTIPS = [4, 8, 12, 16, 20];
const FINGER_MCPS = [2, 5, 9, 13, 17]; // thumb MCP/CMC, index, middle, ring, pinky MCP

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function dist2(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

function emaFactor(ratePerSec, dt) {
  return 1 - Math.exp(-ratePerSec * dt);
}

/**
 * Tracks a single hand slot with smoothed position, brush size,
 * and a rolling velocity ring-buffer for erraticness calculation.
 */
function createHandSlot() {
  const cap = 48; // ~0.8s at 60fps
  return {
    active: false,
    x: 0.5,
    y: 0.5,
    targetX: 0.5,
    targetY: 0.5,
    prevX: 0.5,
    prevY: 0.5,
    palmSize: 0.16,
    brushRadius: 95,
    openness: 0.8,
    curl: 1.5,
    palmUpScore: 0,
    speed: 0,
    erraticness: 0,
    landmarks: null,
    synthetic: false,
    // Pre-allocated synthetic 21-point landmarks (used in Shift+mouse twin-hand mode)
    _synthLm: Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5, z: 0 })),
    // Ring buffer of recent velocity samples at ~30Hz (framerate-independent)
    sampleX: 0.5,
    sampleY: 0.5,
    sampleT: 0,
    histVx: new Float32Array(cap),
    histVy: new Float32Array(cap),
    histSpd: new Float32Array(cap),
    histT: new Float32Array(cap),
    histHead: 0,
    histCount: 0,
    histCap: cap,
  };
}

export class GestureEngine {
  constructor() {
    this.slots = [createHandSlot(), createHandSlot()];

    // Smoothed global features (exposed to debug overlay & aura)
    this.features = {
      handCount: 0,
      openness: 0.8,
      speed: 0,
      erraticness: 0,
      stillness: 1,
      cupped: 0,
      fist: 0,
      calmScore: 1,
    };

    // Soft weights that always sum to 1 (blended smoothly over ~0.9s)
    this.weights = { calm: 1, tension: 0, anxiety: 0, grounding: 0 };
    this._targetWeights = { calm: 1, tension: 0, anxiety: 0, grounding: 0 };

    // Debounced dominant state
    this.state = "calm";
    this._candidateState = "calm";
    this._candidateSinceMs = 0;

    // Timing trackers
    this._stillSeconds = 0;
    this._lastHandSeenMs = 0;
    this._forcedState = null; // null or one of EMOTION_KEYS
    this._nowSec = 0;
  }

  /** Force an emotion state via keys 1–4, or pass null to return to auto. */
  setForcedState(stateOrNull) {
    this._forcedState = EMOTION_KEYS.includes(stateOrNull) ? stateOrNull : null;
  }

  getForcedState() {
    return this._forcedState;
  }

  /**
   * Main per-frame update.
   *
   * @param {number} dt          Delta time in seconds (clamped)
   * @param {number} nowMs       Current timestamp (performance.now())
   * @param {Array}  rawHands    Array of mirrored 21-landmark arrays from MediaPipe
   * @param {boolean} freshDetect Whether MediaPipe ran a new inference this frame
   * @param {object|null} mouseFallback Optional synthetic hand:
   *   { active, x, y, fist, cupped, distance01 }
   */
  update(dt, nowMs, rawHands, freshDetect, mouseFallback = null) {
    const g = CONFIG.gesture;
    const hCfg = CONFIG.hand;
    this._nowSec = nowMs * 0.001;

    const usingMouse = Boolean(mouseFallback && mouseFallback.active && (!rawHands || rawHands.length === 0));

    if (usingMouse) {
      this._updateFromMouse(dt, nowMs, mouseFallback);
    } else {
      this._updateFromWebcam(dt, nowMs, rawHands || [], freshDetect);
    }

    // Aggregate features across active slots
    const activeSlots = [];
    for (let i = 0; i < this.slots.length; i++) {
      if (this.slots[i].active) activeSlots.push(this.slots[i]);
    }

    const count = activeSlots.length;
    this.features.handCount = count;

    const alphaFeat = emaFactor(g.emaAlpha, dt);

    if (count > 0) {
      this._lastHandSeenMs = nowMs;

      // Combine openness (use min openness so one clenched fist still triggers tension)
      let minOpen = 1;
      let avgOpen = 0;
      let maxSpeed = 0;
      let maxErratic = 0;
      for (let i = 0; i < count; i++) {
        const s = activeSlots[i];
        if (s.openness < minOpen) minOpen = s.openness;
        avgOpen += s.openness;
        if (s.speed > maxSpeed) maxSpeed = s.speed;
        if (s.erraticness > maxErratic) maxErratic = s.erraticness;
      }
      avgOpen /= count;

      // Smooth global features
      this.features.openness += (minOpen - this.features.openness) * alphaFeat;
      this.features.speed += (maxSpeed - this.features.speed) * alphaFeat;
      this.features.erraticness += (maxErratic - this.features.erraticness) * alphaFeat;

      // Stillness: accumulates when speed stays low
      if (this.features.speed < g.stillSpeed) {
        this._stillSeconds = Math.min(g.stillTime * 1.5, this._stillSeconds + dt);
      } else {
        this._stillSeconds = Math.max(0, this._stillSeconds - dt * 2.5);
      }
      const rawStill = clamp01(this._stillSeconds / g.stillTime);
      this.features.stillness += (rawStill - this.features.stillness) * alphaFeat;

      // Cupped signal:
      //  - Two hands close together, moderately curled, facing up-ish, low speed
      //  - Or single hand moderately curled & held still (weaker signal)
      let rawCupped = 0;
      if (usingMouse && mouseFallback.cupped) {
        rawCupped = 1;
      } else if (count >= 2) {
        const a = activeSlots[0];
        const b = activeSlots[1];
        const handDist = Math.hypot(a.x - b.x, a.y - b.y);
        const prox = 1 - smoothstep(g.twoHandDist * 0.45, g.twoHandDist, handDist);
        const slow = 1 - smoothstep(g.cuppedMaxSpeed * 0.4, g.cuppedMaxSpeed, Math.max(a.speed, b.speed));
        const curlScoreA = this._singleHandCupScore(a);
        const curlScoreB = this._singleHandCupScore(b);
        const pairForm = Math.sqrt(curlScoreA * curlScoreB);
        rawCupped = clamp01(prox * slow * pairForm * 1.25);
      } else if (count === 1) {
        const a = activeSlots[0];
        const slow = 1 - smoothstep(g.cuppedMaxSpeed * 0.35, g.cuppedMaxSpeed * 0.85, a.speed);
        const form = this._singleHandCupScore(a);
        // Single-hand cupped requires stillness and stays slightly weaker than two hands
        rawCupped = clamp01(form * slow * (0.45 + 0.55 * this.features.stillness) * 0.82);
      }

      this.features.cupped += (rawCupped - this.features.cupped) * alphaFeat;

      // Fist score: inverse of openness below fistEdge
      const rawFist = usingMouse
        ? (mouseFallback.fist ? 1 : 0)
        : 1 - smoothstep(g.fistFloor, g.fistEdge, this.features.openness);
      this.features.fist = rawFist;

      // Anxiety / erratic score: combines fast movement + erratic direction/accel changes
      const speedSig = smoothstep(g.speedStart, g.speedFull, this.features.speed);
      const errSig = smoothstep(g.erraticStart, g.erraticFull, this.features.erraticness);
      // Fast erratic motion dominates; pure very-fast waving also counts
      const anxietySig = clamp01(Math.max(speedSig * (0.45 + 0.75 * errSig), errSig * speedSig * 1.35));

      // Calm score: slow + open hand
      const slowCalm = 1 - smoothstep(g.speedStart * 0.45, g.speedStart * 1.15, this.features.speed);
      const openCalm = smoothstep(g.fistEdge + 0.12, 0.78, avgOpen);
      const calmSig = clamp01(slowCalm * openCalm);
      this.features.calmScore = calmSig;

      this._resolveEmotion(nowMs, {
        anxiety: anxietySig,
        tension: rawFist,
        grounding: this.features.cupped,
        calm: calmSig,
      }, false);
    } else {
      // No hands detected: decay speed/erraticness and drift gently toward CALM
      this.features.speed += (0 - this.features.speed) * alphaFeat;
      this.features.erraticness += (0 - this.features.erraticness) * alphaFeat;
      this.features.cupped += (0 - this.features.cupped) * alphaFeat;
      this.features.fist += (0 - this.features.fist) * alphaFeat;
      this.features.stillness += (1 - this.features.stillness) * (alphaFeat * 0.35);

      const idleMs = nowMs - this._lastHandSeenMs;
      if (this._forcedState) {
        this._resolveEmotion(nowMs, { anxiety: 0, tension: 0, grounding: 0, calm: 0 }, false);
      } else if (idleMs > g.driftToCalmMs || this._lastHandSeenMs === 0) {
        this._resolveEmotion(nowMs, { anxiety: 0, tension: 0, grounding: 0, calm: 1 }, true);
      }
    }

    // Smoothly blend visual weights toward target weights over ~stateBlendTau
    const tau = this._forcedState ? g.stateBlendTau * 0.75 : g.stateBlendTau;
    const blendAlpha = 1 - Math.exp(-dt / Math.max(0.05, tau));
    let sum = 0;
    for (let i = 0; i < EMOTION_KEYS.length; i++) {
      const k = EMOTION_KEYS[i];
      this.weights[k] += (this._targetWeights[k] - this.weights[k]) * blendAlpha;
      sum += this.weights[k];
    }
    if (sum > 0.0001) {
      for (let i = 0; i < EMOTION_KEYS.length; i++) {
        this.weights[EMOTION_KEYS[i]] /= sum;
      }
    }
  }

  /**
   * Evaluates how "cupped" a single hand looks:
   * - moderate openness (neither flat wide-open nor tight fist)
   * - fingers curled inward (tip-to-MCP shorter than straight)
   * - mild bonus if palm faces upward/inward (wrist below MCPs)
   */
  _singleHandCupScore(slot) {
    const g = CONFIG.gesture;
    const halfBand = g.cuppedOpennessBand * 0.5;
    const openDist = Math.abs(slot.openness - g.cuppedOpennessCenter);
    const openBand = 1 - smoothstep(halfBand * 0.35, halfBand, openDist);
    const curlScore = 1 - smoothstep(g.cuppedCurlFloor, g.cuppedCurlEdge, slot.curl);
    // Avoid mistaking a tight fist for cupped
    const notFist = smoothstep(g.fistFloor + 0.08, g.fistEdge + 0.04, slot.openness);
    const orientBonus = 0.78 + 0.22 * slot.palmUpScore;
    return clamp01(openBand * (0.45 + 0.55 * curlScore) * notFist * orientBonus);
  }

  /**
   * Resolves priority, hysteresis debounce, and target soft weights.
   * Priority when signals conflict: erratic (anxiety) > fist (tension) > cupped (grounding) > calm
   */
  _resolveEmotion(nowMs, signals, noHands) {
    const g = CONFIG.gesture;

    if (this._forcedState) {
      this.state = this._forcedState;
      this._candidateState = this._forcedState;
      this._candidateSinceMs = nowMs;
      for (let i = 0; i < EMOTION_KEYS.length; i++) {
        const k = EMOTION_KEYS[i];
        this._targetWeights[k] = k === this._forcedState ? 1 : 0;
      }
      return;
    }

    // Determine instantaneous winner according to strict priority
    let rawWinner = "calm";
    if (!noHands) {
      if (signals.anxiety >= 0.42) {
        rawWinner = "anxiety";
      } else if (signals.tension >= 0.48) {
        rawWinner = "tension";
      } else if (signals.grounding >= 0.42) {
        rawWinner = "grounding";
      } else {
        rawWinner = "calm";
      }
    }

    // Hysteresis / debounce (minimum ~400ms before switching active state)
    if (rawWinner !== this._candidateState) {
      this._candidateState = rawWinner;
      this._candidateSinceMs = nowMs;
    } else if (rawWinner !== this.state && nowMs - this._candidateSinceMs >= g.debounceMs) {
      this.state = rawWinner;
    }

    // Build soft target weights summing to 1:
    // Dominant debounced state carries primary weight; secondary real signals
    // subtly bleed in so transitions feel watercolor-organic rather than stepped.
    let wCalm = 0.05 + signals.calm * 0.35;
    let wTension = signals.tension * 0.28;
    let wAnxiety = signals.anxiety * 0.28;
    let wGrounding = signals.grounding * 0.28;

    if (this.state === "calm") wCalm += 1.05;
    else if (this.state === "tension") wTension += 1.25;
    else if (this.state === "anxiety") wAnxiety += 1.25;
    else if (this.state === "grounding") wGrounding += 1.15;

    if (noHands) {
      wCalm = 1;
      wTension = 0;
      wAnxiety = 0;
      wGrounding = 0;
    }

    const total = wCalm + wTension + wAnxiety + wGrounding;
    this._targetWeights.calm = wCalm / total;
    this._targetWeights.tension = wTension / total;
    this._targetWeights.anxiety = wAnxiety / total;
    this._targetWeights.grounding = wGrounding / total;
  }

  _updateFromWebcam(dt, nowMs, rawHands, freshDetect) {
    const hCfg = CONFIG.hand;
    const g = CONFIG.gesture;

    // Match incoming hands to existing slots by nearest palm center to prevent ID swaps
    const assigned = [-1, -1]; // rawHand index per slot
    if (rawHands.length === 1) {
      const palm = rawHands[0][MIDDLE_MCP];
      if (this.slots[0].active && this.slots[1].active) {
        const d0 = Math.hypot(palm.x - this.slots[0].x, palm.y - this.slots[0].y);
        const d1 = Math.hypot(palm.x - this.slots[1].x, palm.y - this.slots[1].y);
        assigned[d0 <= d1 ? 0 : 1] = 0;
      } else if (this.slots[1].active && !this.slots[0].active) {
        assigned[1] = 0;
      } else {
        assigned[0] = 0;
      }
    } else if (rawHands.length >= 2) {
      const p0 = rawHands[0][MIDDLE_MCP];
      const p1 = rawHands[1][MIDDLE_MCP];
      if (this.slots[0].active || this.slots[1].active) {
        const straight =
          Math.hypot(p0.x - this.slots[0].x, p0.y - this.slots[0].y) +
          Math.hypot(p1.x - this.slots[1].x, p1.y - this.slots[1].y);
        const swapped =
          Math.hypot(p1.x - this.slots[0].x, p1.y - this.slots[0].y) +
          Math.hypot(p0.x - this.slots[1].x, p0.y - this.slots[1].y);
        if (swapped < straight) {
          assigned[0] = 1;
          assigned[1] = 0;
        } else {
          assigned[0] = 0;
          assigned[1] = 1;
        }
      } else {
        assigned[0] = 0;
        assigned[1] = 1;
      }
    }

    const posAlpha = emaFactor(hCfg.smoothing, dt);
    const brushAlpha = emaFactor(hCfg.brushSmoothing, dt);

    for (let sIdx = 0; sIdx < 2; sIdx++) {
      const slot = this.slots[sIdx];
      const rawIdx = assigned[sIdx];

      if (rawIdx < 0) {
        slot.active = false;
        slot.landmarks = null;
        slot.histCount = 0;
        continue;
      }

      const lm = rawHands[rawIdx];
      const wrist = lm[WRIST];
      const middleMcp = lm[MIDDLE_MCP];
      const wasActive = slot.active;

      slot.active = true;
      slot.synthetic = false;
      slot.landmarks = lm;
      slot.targetX = middleMcp.x;
      slot.targetY = middleMcp.y;

      if (!wasActive) {
        slot.x = slot.targetX;
        slot.y = slot.targetY;
        slot.prevX = slot.targetX;
        slot.prevY = slot.targetY;
        slot.histCount = 0;
        slot.sampleX = slot.targetX;
        slot.sampleY = slot.targetY;
        slot.sampleT = this._nowSec;
      } else {
        slot.prevX = slot.x;
        slot.prevY = slot.y;
        slot.x += (slot.targetX - slot.x) * posAlpha;
        slot.y += (slot.targetY - slot.y) * posAlpha;
      }

      // Estimate hand distance from camera via wrist → middle MCP distance
      const palmSize = Math.max(0.025, dist2(wrist, middleMcp));
      slot.palmSize += (palmSize - slot.palmSize) * brushAlpha;

      const sizeNorm = clamp01((slot.palmSize - hCfg.palmSizeMin) / (hCfg.palmSizeMax - hCfg.palmSizeMin));
      const targetBrush = hCfg.brushMin + sizeNorm * (hCfg.brushMax - hCfg.brushMin);
      slot.brushRadius += (targetBrush - slot.brushRadius) * brushAlpha;

      if (freshDetect || !wasActive) {
        // Openness: avg(tip → wrist) / palmSize, normalized to [0..1]
        let tipSum = 0;
        let curlSum = 0;
        for (let f = 0; f < 5; f++) {
          tipSum += dist2(lm[FINGERTIPS[f]], wrist);
          curlSum += dist2(lm[FINGERTIPS[f]], lm[FINGER_MCPS[f]]);
        }
        const tipRatio = (tipSum / 5) / palmSize;
        const open01 = clamp01((tipRatio - g.opennessLow) / (g.opennessHigh - g.opennessLow));
        slot.openness += (open01 - slot.openness) * 0.45;

        // Finger curl: avg(tip → MCP) / palmSize (lower = curled inward)
        const curlRatio = (curlSum / 5) / palmSize;
        slot.curl += (curlRatio - slot.curl) * 0.45;

        // Palm facing up-ish / cupped posture: fingertips curl near or below knuckle arc
        const upScore = clamp01(0.5 + (wrist.y - middleMcp.y) * 2.2);
        slot.palmUpScore += (upScore - slot.palmUpScore) * 0.35;
      }

      // Compute velocity & erraticness from smoothed palm motion
      this._pushVelocitySample(slot, dt, wasActive);
    }
  }

  /**
   * Builds a clean anatomical 21-landmark hand silhouette around palm (cx, cy)
   * oriented slightly inward (`side` = -1 left hand leaning right, +1 right hand
   * leaning left) so Shift+mouse twin-hand mode can test cross-hand fingertip arcs.
   */
  _writeSyntheticHand(slot, cx, cy, scale, open01, side) {
    const lm = slot._synthLm;
    const ext = 0.42 + open01 * 0.65;
    // Wrist below-outer from palm center (landmark 9)
    lm[0].x = cx + side * scale * 0.32;
    lm[0].y = cy + scale * 0.96;

    // 5 fingers: [thumb, index, middle, ring, pinky]
    // Each finger radiates inward/upward toward the center so twin fingertips meet cleanly
    const fingers = [
      // [mcpDx, mcpDy, tipDirX, tipDirY, len]
      [-side * 0.34,  0.42, -side * 0.78, -0.35, 0.74], // thumb (1-4)
      [-side * 0.24,  0.02, -side * 0.62, -0.78, 1.02], // index (5-8)
      [-side * 0.02, -0.02, -side * 0.45, -0.92, 1.12], // middle (9-12)
      [ side * 0.20,  0.05, -side * 0.26, -0.94, 1.02], // ring (13-16)
      [ side * 0.40,  0.18, -side * 0.08, -0.92, 0.84], // pinky (17-20)
    ];

    for (let f = 0; f < 5; f++) {
      const [mdx, mdy, tdx, tdy, flen] = fingers[f];
      const baseIdx = f === 0 ? 1 : f * 4 + 1;
      const mx = cx + mdx * scale;
      const my = cy + mdy * scale;
      const reach = flen * scale * ext;

      for (let j = 0; j < 4; j++) {
        const frac = j / 3;
        const idx = baseIdx + j;
        lm[idx].x = mx + tdx * reach * frac;
        lm[idx].y = my + tdy * reach * frac;
        lm[idx].z = 0;
      }
    }
    return lm;
  }

  _updateFromMouse(dt, nowMs, mouse) {
    const hCfg = CONFIG.hand;
    const twinActive = Boolean(mouse.twin);
    const posAlpha = emaFactor(hCfg.smoothing * 1.4, dt);
    const brushAlpha = emaFactor(hCfg.brushSmoothing * 1.4, dt);
    const d01 = clamp01(mouse.distance01 ?? 0.45);
    const targetBrush = hCfg.brushMin + d01 * (hCfg.brushMax - hCfg.brushMin);
    const targetPalm = hCfg.palmSizeMin + d01 * (hCfg.palmSizeMax - hCfg.palmSizeMin);

    const activeCount = twinActive ? 2 : 1;
    if (!twinActive) {
      this.slots[1].active = false;
      this.slots[1].landmarks = null;
      this.slots[1].synthetic = false;
    }

    for (let sIdx = 0; sIdx < activeCount; sIdx++) {
      const slot = this.slots[sIdx];
      const tx = sIdx === 0 ? mouse.x : 1 - mouse.x;
      const ty = mouse.y;
      const wasActive = slot.active;

      slot.active = true;
      slot.synthetic = true;
      slot.targetX = tx;
      slot.targetY = ty;

      if (!wasActive) {
        slot.x = tx;
        slot.y = ty;
        slot.prevX = tx;
        slot.prevY = ty;
        slot.histCount = 0;
        slot.sampleX = tx;
        slot.sampleY = ty;
        slot.sampleT = this._nowSec;
      } else {
        slot.prevX = slot.x;
        slot.prevY = slot.y;
        slot.x += (tx - slot.x) * posAlpha;
        slot.y += (ty - slot.y) * posAlpha;
      }

      slot.brushRadius += (targetBrush - slot.brushRadius) * brushAlpha;
      slot.palmSize = targetPalm;

      if (mouse.fist) {
        slot.openness += (0.04 - slot.openness) * 0.5;
        slot.curl = 0.6;
      } else if (mouse.cupped) {
        slot.openness += (CONFIG.gesture.cuppedOpennessCenter - slot.openness) * 0.5;
        slot.curl = 0.85;
        slot.palmUpScore = 1;
      } else {
        slot.openness += (0.9 - slot.openness) * 0.35;
        slot.curl = 1.5;
      }

      if (twinActive) {
        // Orient each synthetic hand toward the horizontal center so fingertips face each other
        const side = slot.x <= 0.5 ? -1 : 1;
        slot.landmarks = this._writeSyntheticHand(slot, slot.x, slot.y, slot.palmSize * 0.62, slot.openness, side);
      } else {
        slot.landmarks = null;
      }

      this._pushVelocitySample(slot, dt, wasActive);
    }
  }

  /**
   * Samples palm velocity at a steady ~30Hz cadence so erraticness and
   * speed behave identically across 60Hz, 120Hz, and 144Hz monitors.
   */
  _pushVelocitySample(slot, dt, wasActive) {
    if (!wasActive || dt <= 0.0001) {
      slot.speed = 0;
      slot.erraticness = 0;
      return;
    }

    const instSpeed = Math.hypot(slot.x - slot.prevX, slot.y - slot.prevY) / dt;
    const speedAlpha = emaFactor(14, dt);
    slot.speed += (instSpeed - slot.speed) * speedAlpha;

    const sampleDt = this._nowSec - slot.sampleT;
    if (sampleDt >= 0.03) {
      const vx = (slot.x - slot.sampleX) / sampleDt;
      const vy = (slot.y - slot.sampleY) / sampleDt;
      const spd = Math.hypot(vx, vy);

      const idx = slot.histHead;
      slot.histVx[idx] = vx;
      slot.histVy[idx] = vy;
      slot.histSpd[idx] = spd;
      slot.histT[idx] = this._nowSec;
      slot.histHead = (idx + 1) % slot.histCap;
      if (slot.histCount < slot.histCap) slot.histCount++;

      slot.sampleX = slot.x;
      slot.sampleY = slot.y;
      slot.sampleT = this._nowSec;

      slot.erraticness = this._computeErraticness(slot);
    }
  }

  /**
   * Measures erraticness over the last ~0.6s window:
   * - ratio of direction reversals (negative velocity dot product or axis sign flips)
   * - acceleration variance normalized by movement
   * Speed-gated so micro-tremor on a still hand reads near 0.
   */
  _computeErraticness(slot) {
    const win = CONFIG.gesture.erraticWindow;
    const cutoff = this._nowSec - win;
    const n = slot.histCount;
    if (n < 4) return 0;

    let flips = 0;
    let pairs = 0;
    let accSum = 0;
    let accSqSum = 0;
    let accCount = 0;
    let spdSum = 0;
    let spdCount = 0;

    // Walk oldest → newest inside the rolling window
    const startOffset = n;
    let hasPrev = false;
    let pVx = 0, pVy = 0, pT = 0;

    for (let k = startOffset; k >= 1; k--) {
      const i = (slot.histHead - k + slot.histCap) % slot.histCap;
      const t = slot.histT[i];
      if (t < cutoff) continue;

      const vx = slot.histVx[i];
      const vy = slot.histVy[i];
      const spd = slot.histSpd[i];
      spdSum += spd;
      spdCount++;

      if (hasPrev) {
        const dt = t - pT;
        if (dt > 0.005) {
          const prevSpd = Math.hypot(pVx, pVy);
          if (spd > 0.12 && prevSpd > 0.12) {
            pairs++;
            const dot = vx * pVx + vy * pVy;
            // Count sharp turn (> 90 deg) or axis sign flip while moving noticeably
            if (dot < 0 || (vx * pVx < -0.025) || (vy * pVy < -0.025)) {
              flips++;
            }
          }
          const ax = (vx - pVx) / dt;
          const ay = (vy - pVy) / dt;
          const aMag = Math.hypot(ax, ay);
          accSum += aMag;
          accSqSum += aMag * aMag;
          accCount++;
        }
      }
      pVx = vx;
      pVy = vy;
      pT = t;
      hasPrev = true;
    }

    const avgSpd = spdCount > 0 ? spdSum / spdCount : 0;
    const motionGate = smoothstep(0.09, 0.24, avgSpd);
    if (motionGate <= 0.01) return 0;

    const flipRatio = pairs > 0 ? clamp01((flips / pairs) * 2.2) : 0;
    let accScore = 0;
    if (accCount > 2) {
      const mean = accSum / accCount;
      const variance = Math.max(0, accSqSum / accCount - mean * mean);
      const std = Math.sqrt(variance);
      // Empirical scaling for normalized screen coords (units/s^2) at 30Hz cadence
      accScore = clamp01(std / 8.0);
    }

    return clamp01((flipRatio * 0.58 + accScore * 0.52) * motionGate);
  }
}
