/* ============================================================
   Digital Mood Ring — halftone paper veil
   Concept and instructions by Adriana Fiume.

   Covers the aura painting with an archival paper-textured
   halftone dot screen. As the user's hand moves across the
   screen, halftone dots shrink and dissolve along a softly
   feathered ink-wipe trail, revealing the aura underneath.
   Over ~8–12 seconds (configurable), the dots gently regrow.

   Uses two pre-allocated offscreen canvases:
     - paperCanvas : pre-rendered paper sheet + subtle grain
                     + resting halftone texture
     - veilCanvas  : per-frame masked veil composited onto stage
   Zero per-frame array allocations.
   ============================================================ */

import { CONFIG } from "./config.js";

function smoothstep(e0, e1, x) {
  const t = x <= e0 ? 0 : x >= e1 ? 1 : (x - e0) / (e1 - e0);
  return t * t * (3 - 2 * t);
}

export class PaperVeil {
  constructor() {
    this.width = 0;
    this.height = 0;
    this.dpr = 1;

    this.spacing = CONFIG.veil.dotSpacing;
    this.cols = 0;
    this.rows = 0;

    // Per-dot veil opacity in [0..1] (1 = fully covered, 0 = fully erased)
    this.opacity = new Float32Array(0);
    // Subtle per-dot organic variance so regrow & dissolve feel like real ink/paper
    this.cellJitter = new Float32Array(0);
    this.regrowScale = new Float32Array(0);

    // Configurable regrow duration in seconds (default 10s, range 8-12s)
    this.regrowSeconds = CONFIG.veil.regrowSeconds;

    // Veil surface source: "paper" (halftone archival paper) or "camera" (live mirrored video)
    this.mode = "paper";
    this.video = null;

    // Offscreen canvases
    this.paperCanvas = document.createElement("canvas");
    this.paperCtx = this.paperCanvas.getContext("2d", { alpha: false });

    this.veilCanvas = document.createElement("canvas");
    this.veilCtx = this.veilCanvas.getContext("2d");

    this._fullyCovered = true;
    this._needsRedraw = true;
  }

  setVideoSource(videoEl) {
    this.video = videoEl || null;
  }

  setMode(mode) {
    const next = mode === "camera" ? "camera" : "paper";
    if (next === this.mode) return;
    this.mode = next;
    this._needsRedraw = true;
  }

  isCameraActive() {
    return (
      this.mode === "camera" &&
      Boolean(this.video) &&
      this.video.readyState >= 2 &&
      this.video.videoWidth > 0 &&
      this.video.videoHeight > 0
    );
  }

  /**
   * Computes CSS-space object-fit: cover rect for the live video stream.
   */
  getVideoCoverRect() {
    const w = this.width;
    const h = this.height;
    const vw = this.video?.videoWidth || w || 1;
    const vh = this.video?.videoHeight || h || 1;
    const scale = Math.max(w / vw, h / vh);
    const drawW = vw * scale;
    const drawH = vh * scale;
    return {
      drawW,
      drawH,
      offsetX: (w - drawW) * 0.5,
      offsetY: (h - drawH) * 0.5,
    };
  }

  /**
   * Maps mirrored normalized camera coordinates [0..1] to stage CSS pixels.
   * In camera-veil mode, applies the exact cover-crop transform so the hand
   * brush aligns pixel-for-pixel with the user's hand in the video feed.
   */
  mapCameraPoint(nx, ny, out) {
    if (this.isCameraActive()) {
      const r = this.getVideoCoverRect();
      out.x = r.offsetX + nx * r.drawW;
      out.y = r.offsetY + ny * r.drawH;
    } else {
      out.x = nx * this.width;
      out.y = ny * this.height;
    }
    return out;
  }

  _drawMirroredVideo(ctx) {
    const r = this.getVideoCoverRect();
    ctx.save();
    ctx.translate(this.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(this.video, r.offsetX, r.offsetY, r.drawW, r.drawH);
    ctx.restore();
  }

  setRegrowSeconds(seconds) {
    this.regrowSeconds = Math.max(2, Math.min(60, Number(seconds) || CONFIG.veil.regrowSeconds));
  }

  /**
   * Resizes offscreen buffers and preserves the relative cleared pattern
   * if a previous grid already existed.
   */
  resize(cssWidth, cssHeight, dpr = 1) {
    const w = Math.max(1, Math.round(cssWidth));
    const h = Math.max(1, Math.round(cssHeight));
    const scale = Math.min(dpr, 1.5); // crisp halftone dots without blowing fill-rate

    const oldCols = this.cols;
    const oldRows = this.rows;
    const oldOpacity = this.opacity;

    this.width = w;
    this.height = h;
    this.dpr = scale;

    // Choose adaptive dot spacing to stay under CONFIG.veil.maxDots on huge monitors
    let s = CONFIG.veil.dotSpacing;
    while (Math.ceil(w / s) * Math.ceil(h / s) > CONFIG.veil.maxDots) {
      s += 1;
    }
    this.spacing = s;
    this.cols = Math.ceil(w / s) + 1;
    this.rows = Math.ceil(h / s) + 1;

    const total = this.cols * this.rows;
    this.opacity = new Float32Array(total);
    this.cellJitter = new Float32Array(total);
    this.regrowScale = new Float32Array(total);

    // Deterministic lightweight hash per cell for organic paper/halftone variance
    let anyCleared = false;
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const idx = r * this.cols + c;
        const hash = Math.sin(c * 127.1 + r * 311.7) * 43758.5453;
        const frac = hash - Math.floor(hash);
        this.cellJitter[idx] = (frac - 0.5) * 0.16; // +/- 8% radius/threshold variance
        this.regrowScale[idx] = 0.84 + frac * 0.32; // 0.84..1.16 regrow variance

        if (oldCols > 0 && oldRows > 0 && oldOpacity.length > 0) {
          const oc = Math.min(oldCols - 1, Math.floor((c / this.cols) * oldCols));
          const or = Math.min(oldRows - 1, Math.floor((r / this.rows) * oldRows));
          const val = oldOpacity[or * oldCols + oc];
          this.opacity[idx] = val;
          if (val < 0.999) anyCleared = true;
        } else {
          this.opacity[idx] = 1;
        }
      }
    }

    this.paperCanvas.width = Math.round(w * scale);
    this.paperCanvas.height = Math.round(h * scale);
    this.veilCanvas.width = Math.round(w * scale);
    this.veilCanvas.height = Math.round(h * scale);

    this._renderPaperTexture();
    this._fullyCovered = !anyCleared;
    this._needsRedraw = true;
  }

  /**
   * Pre-renders the warm archival paper sheet with delicate grain
   * and faint resting print halftone dots.
   */
  _renderPaperTexture() {
    const ctx = this.paperCtx;
    const w = this.width;
    const h = this.height;
    const s = this.spacing;

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // Warm paper radial gradient matching the start screen (#EFEBE2 -> #E4DFD3)
    const grad = ctx.createRadialGradient(
      w * 0.5, h * 0.08, 0,
      w * 0.5, h * 0.45, Math.hypot(w, h) * 0.85
    );
    grad.addColorStop(0, "#F1EDE4");
    grad.addColorStop(0.55, "#ECE7DC");
    grad.addColorStop(1, "#E2DDD0");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle tactile archival paper fibers / speckles
    const speckleCount = Math.min(2800, Math.round((w * h) / 480));
    let seed = 41923;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < speckleCount; i++) {
      const px = rand() * w;
      const py = rand() * h;
      const sz = 0.7 + rand() * 1.4;
      const warm = rand() > 0.45;
      ctx.fillStyle = warm
        ? `rgba(110, 96, 78, ${0.025 + rand() * 0.04})`
        : `rgba(255, 252, 246, ${0.08 + rand() * 0.1})`;
      ctx.fillRect(px, py, sz, sz);
    }

    // Regular print halftone micro-dots on the untouched paper sheet
    // so the veil immediately reads as tactile risograph/letterpress paper
    ctx.fillStyle = "rgba(43, 38, 32, 0.055)";
    const baseR = Math.max(1.1, s * 0.13);
    ctx.beginPath();
    for (let r = 0; r < this.rows; r++) {
      const cy = (r + 0.5) * s;
      for (let c = 0; c < this.cols; c++) {
        const cx = (c + 0.5) * s;
        ctx.moveTo(cx + baseR, cy);
        ctx.arc(cx, cy, baseR, 0, Math.PI * 2);
      }
    }
    ctx.fill();

    ctx.restore();
  }

  /**
   * Instantly re-covers the entire screen with the paper veil.
   */
  reset() {
    this.opacity.fill(1);
    this._fullyCovered = true;
    this._needsRedraw = true;
  }

  /**
   * Erases a soft-feathered stroke along (x0, y0) -> (x1, y1) in CSS px.
   * Interpolates intermediate stamps so rapid hand wipes leave a lush,
   * continuous ink-wipe path without gaps.
   */
  eraseStroke(x0, y0, x1, y1, radiusPx, strengthScale = 1) {
    if (this.cols === 0 || radiusPx <= 1) return;

    const dx = x1 - x0;
    const dy = y1 - y0;
    const dist = Math.hypot(dx, dy);
    const step = Math.max(4, radiusPx * 0.28);
    const steps = Math.max(1, Math.min(14, Math.ceil(dist / step)));

    // Keep per-frame total erasure smooth whether moving slowly or fast
    const baseErase = CONFIG.veil.erasePerSample * strengthScale;
    const perStamp = steps > 1 ? Math.min(0.45, baseErase * (1.25 / Math.sqrt(steps))) : baseErase;

    for (let i = 0; i <= steps; i++) {
      const t = steps === 0 ? 1 : i / steps;
      this._stamp(x0 + dx * t, y0 + dy * t, radiusPx, perStamp);
    }
  }

  _stamp(cx, cy, radiusPx, strength) {
    const s = this.spacing;
    const invS = 1 / s;
    const feather = CONFIG.veil.feather;

    const cMin = Math.max(0, Math.floor((cx - radiusPx) * invS) - 1);
    const cMax = Math.min(this.cols - 1, Math.ceil((cx + radiusPx) * invS));
    const rMin = Math.max(0, Math.floor((cy - radiusPx) * invS) - 1);
    const rMax = Math.min(this.rows - 1, Math.ceil((cy + radiusPx) * invS));

    const rSqMax = radiusPx * radiusPx;
    const invR = 1 / radiusPx;
    let changed = false;

    for (let r = rMin; r <= rMax; r++) {
      const py = (r + 0.5) * s;
      const dy = py - cy;
      const dySq = dy * dy;
      const rowOffset = r * this.cols;

      for (let c = cMin; c <= cMax; c++) {
        const px = (c + 0.5) * s;
        const dx = px - cx;
        const dSq = dx * dx + dySq;
        if (dSq >= rSqMax) continue;

        const idx = rowOffset + c;
        const cur = this.opacity[idx];
        if (cur <= 0.001) continue;

        // Soft feathered radial falloff + tiny cell variance for ink-wipe organic edge
        const dNorm = Math.sqrt(dSq) * invR + this.cellJitter[idx] * 0.45;
        const falloff = 1 - smoothstep(feather, 1.0, dNorm);
        if (falloff <= 0) continue;

        const next = cur - strength * falloff;
        this.opacity[idx] = next > 0 ? next : 0;
        changed = true;
      }
    }

    if (changed) {
      this._fullyCovered = false;
      this._needsRedraw = true;
    }
  }

  /**
   * Slowly regrows untouched veil dots back toward 1.0 over regrowSeconds.
   */
  update(dt) {
    if (this._fullyCovered || this.opacity.length === 0) return;

    const baseRate = dt / this.regrowSeconds;
    let anyOpen = false;
    const op = this.opacity;
    const scale = this.regrowScale;
    const len = op.length;

    for (let i = 0; i < len; i++) {
      const v = op[i];
      if (v < 1) {
        const next = v + baseRate * scale[i];
        if (next >= 1) {
          op[i] = 1;
        } else {
          op[i] = next;
          anyOpen = true;
        }
      }
    }

    this._fullyCovered = !anyOpen;
    this._needsRedraw = true;
  }

  /**
   * Composites the paper or live-camera veil onto the main stage canvas.
   * Assumes stageCtx is scaled to CSS coordinates.
   */
  draw(stageCtx) {
    if (this.width === 0 || this.height === 0) return;

    const useCamera = this.isCameraActive();

    // Fast path when live camera veil is 100% intact: blit directly without mask work
    if (useCamera && this._fullyCovered) {
      this._drawMirroredVideo(stageCtx);
      return;
    }

    if (useCamera || this._needsRedraw) {
      this._rebuildVeilCanvas(useCamera);
      this._needsRedraw = false;
    }

    stageCtx.drawImage(this.veilCanvas, 0, 0, this.width, this.height);
  }

  _rebuildVeilCanvas(useCamera = false) {
    const ctx = this.veilCtx;
    const w = this.width;
    const h = this.height;
    const s = this.spacing;

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // Fast path: paper veil is 100% intact → copy pre-rendered paper directly
    if (!useCamera && this._fullyCovered) {
      ctx.globalCompositeOperation = "source-over";
      ctx.drawImage(this.paperCanvas, 0, 0, w, h);
      ctx.restore();
      return;
    }

    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = "#000";

    const op = this.opacity;
    const cols = this.cols;
    const rows = this.rows;
    // Radius > s * sqrt(2)/2 ensures op=1 circles cover corners seamlessly
    const maxR = s * 0.725;

    // Pass 1: Deep interior untouched cells collapsed into horizontal spans (fast!)
    // Boundary cells (adjacent to any cleared cell) are drawn as smooth circles in Pass 2
    // so there are never blocky square stair-steps on the dissolving edge.
    const isSolidInterior = (r, c) => {
      if (op[r * cols + c] < 0.992) return false;
      const r0 = r > 0 ? r - 1 : 0;
      const r1 = r < rows - 1 ? r + 1 : rows - 1;
      const c0 = c > 0 ? c - 1 : 0;
      const c1 = c < cols - 1 ? c + 1 : cols - 1;
      for (let rr = r0; rr <= r1; rr++) {
        const off = rr * cols;
        for (let cc = c0; cc <= c1; cc++) {
          if (op[off + cc] < 0.992) return false;
        }
      }
      return true;
    };

    for (let r = 0; r < rows; r++) {
      const y = r * s;
      let runStart = -1;

      for (let c = 0; c <= cols; c++) {
        const interior = c < cols && isSolidInterior(r, c);
        if (interior && runStart === -1) {
          runStart = c;
        } else if (!interior && runStart !== -1) {
          ctx.fillRect(runStart * s - 0.35, y - 0.35, (c - runStart) * s + 0.7, s + 0.7);
          runStart = -1;
        }
      }
    }

    // Pass 2: Boundary + dissolving / regrowing halftone dots batched in one crisp path
    ctx.beginPath();
    for (let r = 0; r < rows; r++) {
      const rowOffset = r * cols;
      const cy = (r + 0.5) * s;
      for (let c = 0; c < cols; c++) {
        const v = op[rowOffset + c];
        if (v <= 0.015) continue;
        if (v >= 0.992 && isSolidInterior(r, c)) continue;
        const rad = maxR * Math.pow(v, 0.74);
        if (rad < 0.65) continue;
        const cx = (c + 0.5) * s;
        ctx.moveTo(cx + rad, cy);
        ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      }
    }
    ctx.fill();

    // Pass 3: Fill the seamless mask with live mirrored camera video or archival paper
    ctx.globalCompositeOperation = "source-in";
    if (useCamera) {
      this._drawMirroredVideo(ctx);
    } else {
      ctx.drawImage(this.paperCanvas, 0, 0, w, h);
    }

    ctx.restore();
  }

  /** Returns approximate cleared fraction [0..1] for optional debug display. */
  getClearedFraction() {
    const len = this.opacity.length;
    if (len === 0) return 0;
    let sum = 0;
    for (let i = 0; i < len; i++) sum += 1 - this.opacity[i];
    return sum / len;
  }
}
