/* ============================================================
   Digital Mood Ring — main entry & 60fps orchestration loop
   Concept and instructions by Adriana Fiume.

   Ties together:
     - HandTracker (MediaPipe HandLandmarker, ~30fps throttled)
     - GestureEngine (features, priority, debounce, soft weights)
     - AuraCanvas (watercolor field + organic blob + particles)
     - PaperVeil (halftone dot veil erased by hand & regrowing)
     - AmbientSound (optional generative Web Audio soundscape)
     - UIController (minimal old-print UI + mouse/keyboard fallback)
   ============================================================ */

import { CONFIG } from "./config.js";
import { HandTracker } from "./handTracker.js";
import { GestureEngine, EMOTION_LABELS } from "./gestures.js";
import { AuraCanvas } from "./aura.js";
import { PaperVeil } from "./veil.js";
import { HandConstellation } from "./handArt.js";
import { AmbientSound } from "./sound.js";
import { UIController } from "./ui.js";

// Hand skeleton edges for the D-key debug overlay
const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

const stage = document.getElementById("stage");
const stageCtx = stage.getContext("2d", { alpha: false });
const videoEl = document.getElementById("camera");

const tracker = new HandTracker(videoEl);
const gestures = new GestureEngine();
const aura = new AuraCanvas();
const veil = new PaperVeil();
veil.setVideoSource(videoEl);
const handArt = new HandConstellation();
const sound = new AmbientSound();

let cssWidth = window.innerWidth;
let cssHeight = window.innerHeight;
let dpr = Math.min(window.devicePixelRatio || 1, CONFIG.quality.maxDpr);

let started = false;
let mouseOnlyMode = false;
let noHandSeconds = 0;

// FPS measurement (smoothed)
let fpsSmooth = 60;
let lastFrameMs = performance.now();
let lastDebugUpdateMs = 0;

// Mouse / touch fallback state (for testing without a camera)
const mouse = {
  active: false,
  x: 0.5,
  y: 0.5,
  fist: false,
  cupped: false,
  twin: false, // hold Shift to mirror a second hand for two-hand arc testing
  distance01: 0.48,
  lastInteractMs: 0,
};

// Reusable per-frame buffers (zero allocation)
const activeHands = [];
const _ptA = { x: 0, y: 0 };
const _ptB = { x: 0, y: 0 };
const _soundTelemetry = {
  x: 0.5,
  y: 0.5,
  openness: 0.75,
  handCount: 0,
  arcIntensity: 0,
  arcIgnited: false,
  arcPanX: 0.5,
};

const ui = new UIController({
  onBegin: () => startWithCamera(),
  onRetry: () => startWithCamera(),
  onMouseMode: () => startMouseMode(),
  onTintChange: (hex) => aura.setTint(hex),
  onSkeletonToggle: (on) => handArt.setEnabled(on),
  onVeilModeChange: (mode) => veil.setMode(mode),
  onResetVeil: () => veil.reset(),
  onRegrowChange: (sec) => veil.setRegrowSeconds(sec),
  onSoundToggle: async () => {
    const on = await sound.toggle();
    ui.setSoundState(on);
  },
});

ui.setRegrowValue(CONFIG.veil.regrowSeconds);

/* ============================================================
   Startup flows (webcam + MediaPipe, or mouse-only fallback)
   ============================================================ */

async function startWithCamera() {
  ui.setStarting();
  try {
    await tracker.start(() => {
      ui.setStarting();
    });
    mouseOnlyMode = false;
    started = true;
    noHandSeconds = 0;
    ui.setCameraAvailable(true);
    ui.hideStartScreen();
  } catch (err) {
    console.error("[Digital Mood Ring] Camera/model startup error:", err);
    ui.showError(err, true);
  }
}

function startMouseMode() {
  tracker.stop();
  mouseOnlyMode = true;
  started = true;
  noHandSeconds = 0;
  ui.setCameraAvailable(false);
  ui.hideStartScreen();
}

/* ============================================================
   Resize & DPR handling
   ============================================================ */

function handleResize() {
  cssWidth = Math.max(1, window.innerWidth);
  cssHeight = Math.max(1, window.innerHeight);
  dpr = Math.min(window.devicePixelRatio || 1, CONFIG.quality.maxDpr);

  stage.width = Math.round(cssWidth * dpr);
  stage.height = Math.round(cssHeight * dpr);
  stage.style.width = `${cssWidth}px`;
  stage.style.height = `${cssHeight}px`;

  aura.resize(cssWidth, cssHeight, dpr);
  veil.resize(cssWidth, cssHeight, dpr);
}

window.addEventListener("resize", handleResize);
handleResize();

/* ============================================================
   Mouse, touch & keyboard controls
   ============================================================ */

function updatePointerCoords(clientX, clientY) {
  mouse.x = Math.max(0, Math.min(1, clientX / cssWidth));
  mouse.y = Math.max(0, Math.min(1, clientY / cssHeight));
  mouse.active = true;
  mouse.lastInteractMs = performance.now();
}

stage.addEventListener("pointermove", (e) => {
  if (!started) return;
  mouse.twin = e.shiftKey;
  updatePointerCoords(e.clientX, e.clientY);
});

stage.addEventListener("pointerdown", (e) => {
  if (!started || e.button !== 0) return;
  mouse.twin = e.shiftKey;
  updatePointerCoords(e.clientX, e.clientY);
  mouse.fist = true;
  mouse.cupped = false;
});

window.addEventListener("keyup", (e) => {
  if (e.key === "Shift") mouse.twin = false;
});

window.addEventListener("pointerup", () => {
  mouse.fist = false;
});

stage.addEventListener("dblclick", (e) => {
  if (!started) return;
  updatePointerCoords(e.clientX, e.clientY);
  mouse.fist = false;
  mouse.cupped = !mouse.cupped;
});

stage.addEventListener(
  "wheel",
  (e) => {
    if (!started) return;
    e.preventDefault();
    const delta = -Math.sign(e.deltaY) * 0.08;
    mouse.distance01 = Math.max(0, Math.min(1, mouse.distance01 + delta));
    mouse.lastInteractMs = performance.now();
    if (!mouse.active) {
      mouse.active = true;
    }
  },
  { passive: false }
);

stage.addEventListener("pointerleave", () => {
  if (!mouse.fist && !mouse.cupped) {
    mouse.active = false;
  }
});

window.addEventListener("keydown", (e) => {
  if (e.key === "Shift") {
    mouse.twin = true;
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const key = e.key.toLowerCase();

  // Keys 1-4 force each emotion state (press same key again or 0 to return to auto)
  const forceMap = { "1": "calm", "2": "tension", "3": "anxiety", "4": "grounding" };
  if (key in forceMap) {
    const next = forceMap[key];
    gestures.setForcedState(gestures.getForcedState() === next ? null : next);
    return;
  }
  if (key === "0") {
    gestures.setForcedState(null);
    return;
  }
  if (key === "escape") {
    gestures.setForcedState(null);
    ui.closePopovers();
    return;
  }

  if (key === "d") {
    ui.toggleDebug();
  } else if (key === "h") {
    ui.toggleSkeleton();
  } else if (key === "?" || (key === "/" && e.shiftKey)) {
    ui.toggleCheatsheet();
  } else if (key === "v") {
    ui.toggleCameraVeil();
  } else if (key === "p") {
    ui.togglePreview();
  } else if (key === "l") {
    ui.toggleLabel();
  } else if (key === "r") {
    veil.reset();
  } else if (key === "f") {
    ui.toggleFullscreen();
  } else if (key === "s") {
    sound.toggle().then((on) => ui.setSoundState(on));
  } else if (key === "[") {
    const next = Math.max(4, veil.regrowSeconds - 2);
    veil.setRegrowSeconds(next);
    ui.setRegrowValue(next);
  } else if (key === "]") {
    const next = Math.min(24, veil.regrowSeconds + 2);
    veil.setRegrowSeconds(next);
    ui.setRegrowValue(next);
  }
});

/* ============================================================
   Debug overlay drawing (hand landmarks + brush rings)
   ============================================================ */

function drawDebugHands(ctx) {
  ctx.save();
  ctx.lineWidth = 1.5;

  for (let i = 0; i < gestures.slots.length; i++) {
    const slot = gestures.slots[i];
    if (!slot.active) continue;

    // Camera hands use exact cover-crop mapping in camera-veil mode; mouse uses viewport space
    const useCamMap = Boolean(slot.landmarks && !slot.synthetic);
    if (useCamMap) {
      veil.mapCameraPoint(slot.x, slot.y, _ptA);
    } else {
      _ptA.x = slot.x * cssWidth;
      _ptA.y = slot.y * cssHeight;
    }
    const px = _ptA.x;
    const py = _ptA.y;

    // Brush radius ring
    ctx.strokeStyle = veil.isCameraActive()
      ? "rgba(239, 235, 226, 0.85)"
      : "rgba(43, 38, 32, 0.55)";
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.arc(px, py, slot.brushRadius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Palm center dot
    ctx.fillStyle = "#E63B1F";
    ctx.beginPath();
    ctx.arc(px, py, 5, 0, Math.PI * 2);
    ctx.fill();

    // 21-point skeleton when landmarks exist
    const lm = slot.landmarks;
    if (lm && lm.length >= 21) {
      ctx.strokeStyle = veil.isCameraActive()
        ? "rgba(239, 235, 226, 0.8)"
        : "rgba(43, 38, 32, 0.65)";
      ctx.beginPath();
      for (let c = 0; c < HAND_CONNECTIONS.length; c++) {
        const [a, b] = HAND_CONNECTIONS[c];
        if (useCamMap) {
          veil.mapCameraPoint(lm[a].x, lm[a].y, _ptA);
          veil.mapCameraPoint(lm[b].x, lm[b].y, _ptB);
        } else {
          _ptA.x = lm[a].x * cssWidth;
          _ptA.y = lm[a].y * cssHeight;
          _ptB.x = lm[b].x * cssWidth;
          _ptB.y = lm[b].y * cssHeight;
        }
        ctx.moveTo(_ptA.x, _ptA.y);
        ctx.lineTo(_ptB.x, _ptB.y);
      }
      ctx.stroke();

      ctx.fillStyle = "#1F6F8B";
      for (let j = 0; j < 21; j++) {
        if (useCamMap) {
          veil.mapCameraPoint(lm[j].x, lm[j].y, _ptA);
        } else {
          _ptA.x = lm[j].x * cssWidth;
          _ptA.y = lm[j].y * cssHeight;
        }
        ctx.beginPath();
        ctx.arc(_ptA.x, _ptA.y, j === 9 ? 5 : 2.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  ctx.restore();
}

function formatDebugPanel() {
  const f = gestures.features;
  const w = gestures.weights;
  const forced = gestures.getForcedState();
  const modeStr = tracker.ready
    ? `camera (${tracker.delegate})`
    : mouseOnlyMode
    ? "mouse fallback"
    : "idle";

  const localizedState = ui.getEmotionLabel(gestures.state);
  const stateLine = forced
    ? `${localizedState} [FORCED ${forced}]`
    : `${localizedState} (raw: ${gestures.state})`;

  const extra =
    mouse.active && !tracker.ready
      ? `mouse: ${mouse.fist ? "FIST" : mouse.cupped ? "CUPPED" : "open"} | dist ${(mouse.distance01 * 100) | 0}%`
      : `hands: ${f.handCount}`;

  return [
    `FPS        : ${fpsSmooth.toFixed(0)}`,
    `source     : ${modeStr} | ${extra}`,
    `state      : ${stateLine}`,
    `openness   : ${f.openness.toFixed(2)}   fist    : ${f.fist.toFixed(2)}`,
    `speed      : ${f.speed.toFixed(2)}   erratic : ${f.erraticness.toFixed(2)}`,
    `stillness  : ${f.stillness.toFixed(2)}   cupped  : ${f.cupped.toFixed(2)}`,
    `weights    : C ${w.calm.toFixed(2)}  T ${w.tension.toFixed(2)}  A ${w.anxiety.toFixed(2)}  G ${w.grounding.toFixed(2)}`,
    `veil       : ${veil.isCameraActive() ? "camera" : "paper"} | ${Math.round(veil.getClearedFraction() * 100)}% cleared | regrow ${veil.regrowSeconds}s`,
    `arcs       : ${handArt.arcTelemetry.count} active (${Math.round(handArt.arcTelemetry.intensity * 100)}%)`,
    `sound      : ${sound.enabled ? "ON" : "muted"} | scale: ${sound.getActiveScaleName()}`,
    `keys       : 1-4 force | 0 auto | H skeleton | V veil | ? guide | D debug | R reset`,
  ].join("\n");
}

/* ============================================================
   Main 60fps animation loop
   ============================================================ */

function frame(nowMs) {
  requestAnimationFrame(frame);

  const rawDt = (nowMs - lastFrameMs) * 0.001;
  lastFrameMs = nowMs;
  const dt = Math.min(0.05, Math.max(0.001, rawDt));

  if (rawDt > 0 && rawDt < 0.5) {
    fpsSmooth += (1 / rawDt - fpsSmooth) * 0.1;
  }

  // 1. Hand detection (throttled inside HandTracker to ~30fps)
  let rawHands = [];
  let freshDetect = false;
  if (started && tracker.ready) {
    const det = tracker.detect(nowMs);
    rawHands = det.hands;
    freshDetect = det.fresh;
  }

  // Decide if mouse fallback should feed the gesture engine this frame
  const mouseIdleMs = nowMs - mouse.lastInteractMs;
  const mouseAllowed =
    started &&
    rawHands.length === 0 &&
    mouse.active &&
    (mouseOnlyMode || mouse.fist || mouse.cupped || mouseIdleMs < 4500);

  // 2. Gesture analysis & smooth emotion weights
  gestures.update(dt, nowMs, rawHands, freshDetect, mouseAllowed ? mouse : null);

  // Collect active hand slots without allocating a new array
  activeHands.length = 0;
  for (let i = 0; i < gestures.slots.length; i++) {
    const slot = gestures.slots[i];
    if (slot.active) activeHands.push(slot);
  }

  // 3. Erase the veil along each active hand's path & slowly regrow untouched paper/camera
  if (started) {
    for (let i = 0; i < activeHands.length; i++) {
      const h = activeHands[i];
      if (h.landmarks && !h.synthetic) {
        veil.mapCameraPoint(h.prevX, h.prevY, _ptA);
        veil.mapCameraPoint(h.x, h.y, _ptB);
      } else {
        _ptA.x = h.prevX * cssWidth;
        _ptA.y = h.prevY * cssHeight;
        _ptB.x = h.x * cssWidth;
        _ptB.y = h.y * cssHeight;
      }
      veil.eraseStroke(_ptA.x, _ptA.y, _ptB.x, _ptB.y, h.brushRadius, dt * 60);
    }
  }

  // 4. Advance generative aura painting, hand constellation & cross-hand elemental arcs
  aura.update(dt, gestures.weights, activeHands);
  handArt.update(dt, gestures.slots, gestures.weights, veil, cssWidth, cssHeight, aura.hueAngle);
  if (started) {
    handArt.eraseVeilAlongArcs(veil, dt);
  }
  veil.update(dt);

  if (activeHands.length > 0) {
    let sx = 0, sy = 0;
    for (let i = 0; i < activeHands.length; i++) {
      sx += activeHands[i].x;
      sy += activeHands[i].y;
    }
    _soundTelemetry.x = sx / activeHands.length;
    _soundTelemetry.y = sy / activeHands.length;
  } else {
    _soundTelemetry.x = 0.5;
    _soundTelemetry.y = 0.5;
  }
  _soundTelemetry.openness = gestures.features.openness;
  _soundTelemetry.handCount = activeHands.length;
  _soundTelemetry.arcIntensity = handArt.arcTelemetry.intensity;
  _soundTelemetry.arcIgnited = handArt.arcTelemetry.ignited;
  _soundTelemetry.arcPanX = handArt.arcTelemetry.panX;
  sound.update(dt, gestures.weights, gestures.features.speed, _soundTelemetry);

  // 5. Render stage: Aura underneath, Veil on top, Aura Constellation over hand(s)
  stageCtx.save();
  stageCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  aura.draw(stageCtx, gestures.weights);
  veil.draw(stageCtx);
  if (started) {
    handArt.draw(stageCtx, gestures.slots, gestures.weights, aura, veil, cssWidth, cssHeight);
  }
  if (ui.debugVisible) {
    drawDebugHands(stageCtx);
  }
  stageCtx.restore();

  // 6. Update UI state (localized emotion label cross-fade, live cheatsheet highlight, no-hand hint)
  if (started) {
    ui.setActiveEmotionKey(gestures.state);
    ui.setEmotionLabel(ui.getEmotionLabel(gestures.state));

    if (activeHands.length === 0) {
      noHandSeconds += dt;
    } else {
      noHandSeconds = 0;
    }
    // Show "Show your hand to the camera" hint gently when no hand is detected in camera mode
    ui.setHintVisible(!mouseOnlyMode && noHandSeconds > 1.8);
  }

  if (ui.debugVisible && nowMs - lastDebugUpdateMs > 80) {
    lastDebugUpdateMs = nowMs;
    ui.updateDebugText(formatDebugPanel());
  }
}

requestAnimationFrame(frame);

// Clean up webcam stream if the user closes the tab
window.addEventListener("beforeunload", () => {
  tracker.stop();
});
