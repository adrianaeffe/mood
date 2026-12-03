/* ============================================================
   Digital Mood Ring — webcam & MediaPipe HandLandmarker wrapper
   Concept and instructions by Adriana Fiume.

   Loads @mediapipe/tasks-vision from jsdelivr CDN and the
   official hand_landmarker.task model from Google storage.
   Tries GPU delegate first, falls back cleanly to CPU.
   Throttles inference to ~30fps so the 60fps render loop stays
   buttery on mid-range laptops.
   ============================================================ */

import { CONFIG } from "./config.js";

const MP_VERSION = "0.10.14";
const MP_CDN_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}`;
const MP_WASM_URL = `${MP_CDN_BASE}/wasm`;
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

/**
 * Classifies startup errors into user-friendly error states so the
 * start screen can show clear recovery advice.
 */
function makeError(code, message, cause) {
  const err = new Error(message);
  err.code = code;
  if (cause) err.cause = cause;
  return err;
}

export class HandTracker {
  constructor(videoEl) {
    this.video = videoEl;
    this.landmarker = null;
    this.stream = null;
    this.delegate = null; // "GPU" | "CPU"
    this.ready = false;

    this._lastVideoTime = -1;
    this._lastDetectMs = 0;
    this._lastResult = null;
    this._detectIntervalMs = 1000 / CONFIG.hand.detectFps;
  }

  /**
   * Requests front-facing webcam permission and initializes the
   * MediaPipe HandLandmarker model.
   */
  async start(onStatus) {
    // 1. Check browser support / secure context
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw makeError(
        "insecure-context",
        "Camera access requires localhost or HTTPS. Open this page through a local server (e.g. npx serve) or continue with mouse mode."
      );
    }

    // 2. Request camera stream
    if (onStatus) onStatus("Requesting camera…");
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: "user",
          width: { ideal: 640 },
          height: { ideal: 480 },
          frameRate: { ideal: 30, max: 60 },
        },
      });
    } catch (err) {
      const name = err?.name || "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        throw makeError(
          "permission-denied",
          "Camera permission was denied. Allow camera access in your browser's address bar and try again — your video stays strictly on your device.",
          err
        );
      }
      if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "OverconstrainedError") {
        throw makeError(
          "no-camera",
          "No camera was found on this device. Connect a webcam and retry, or try the interactive mouse mode.",
          err
        );
      }
      if (name === "NotReadableError" || name === "TrackStartError") {
        throw makeError(
          "camera-in-use",
          "Your camera appears to be in use by another app. Close the other app and tap Retry.",
          err
        );
      }
      throw makeError(
        "camera-error",
        "Could not start the camera. Check permissions or continue with mouse mode.",
        err
      );
    }

    this.stream = stream;
    this.video.srcObject = stream;

    try {
      await new Promise((resolve, reject) => {
        const onLoaded = () => {
          cleanup();
          resolve();
        };
        const onError = (e) => {
          cleanup();
          reject(e);
        };
        const cleanup = () => {
          this.video.removeEventListener("loadeddata", onLoaded);
          this.video.removeEventListener("error", onError);
        };
        if (this.video.readyState >= 2) {
          resolve();
          return;
        }
        this.video.addEventListener("loadeddata", onLoaded, { once: true });
        this.video.addEventListener("error", onError, { once: true });
      });
      await this.video.play();
    } catch (err) {
      this.stop();
      throw makeError(
        "camera-error",
        "The camera stream could not begin playing. Please retry.",
        err
      );
    }

    // 3. Load MediaPipe Tasks Vision + HandLandmarker model (GPU → CPU fallback)
    if (onStatus) onStatus("Loading hand model…");
    try {
      const visionModule = await import(/* @vite-ignore */ `${MP_CDN_BASE}/vision_bundle.mjs`);
      const { FilesetResolver, HandLandmarker } = visionModule;
      const vision = await FilesetResolver.forVisionTasks(MP_WASM_URL);

      const baseOptions = { modelAssetPath: MODEL_URL };
      const commonConfig = {
        runningMode: "VIDEO",
        numHands: CONFIG.hand.maxHands,
        minHandDetectionConfidence: 0.45,
        minHandPresenceConfidence: 0.45,
        minTrackingConfidence: 0.45,
      };

      try {
        this.landmarker = await HandLandmarker.createFromOptions(vision, {
          ...commonConfig,
          baseOptions: { ...baseOptions, delegate: "GPU" },
        });
        this.delegate = "GPU";
      } catch (gpuErr) {
        console.warn("[Digital Mood Ring] GPU delegate unavailable, falling back to CPU:", gpuErr);
        this.landmarker = await HandLandmarker.createFromOptions(vision, {
          ...commonConfig,
          baseOptions: { ...baseOptions, delegate: "CPU" },
        });
        this.delegate = "CPU";
      }
    } catch (err) {
      this.stop();
      throw makeError(
        "model-failed",
        "The hand-tracking model failed to load. Check your internet connection and tap Retry, or continue with mouse mode.",
        err
      );
    }

    this.ready = true;
    this._lastVideoTime = -1;
    this._lastDetectMs = 0;
    this._lastResult = null;
  }

  /**
   * Throttled detection call invoked every animation frame.
   * Returns { hands: Array<Landmark[]>, fresh: boolean }.
   * Landmarks are returned in mirrored horizontal coordinates (x = 1 - lm.x)
   * so visual motion matches looking into a mirror.
   */
  detect(nowMs) {
    if (!this.ready || !this.landmarker || this.video.readyState < 2) {
      return { hands: [], fresh: false };
    }

    const videoTime = this.video.currentTime;
    const due = nowMs - this._lastDetectMs >= this._detectIntervalMs;

    if (due && videoTime !== this._lastVideoTime) {
      this._lastVideoTime = videoTime;
      this._lastDetectMs = nowMs;
      try {
        const res = this.landmarker.detectForVideo(this.video, nowMs);
        const rawHands = res?.landmarks || [];
        // Mirror x once here so every downstream module speaks mirrored [0..1] space
        const mirrored = new Array(rawHands.length);
        for (let h = 0; h < rawHands.length; h++) {
          const src = rawHands[h];
          const dst = new Array(src.length);
          for (let i = 0; i < src.length; i++) {
            dst[i] = { x: 1 - src[i].x, y: src[i].y, z: src[i].z };
          }
          mirrored[h] = dst;
        }
        this._lastResult = mirrored;
        return { hands: mirrored, fresh: true };
      } catch (err) {
        console.warn("[Digital Mood Ring] Detection frame skipped:", err);
      }
    }

    return { hands: this._lastResult || [], fresh: false };
  }

  stop() {
    this.ready = false;
    if (this.landmarker) {
      try { this.landmarker.close(); } catch { /* ignore */ }
      this.landmarker = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
      this.stream = null;
    }
    if (this.video) {
      this.video.srcObject = null;
    }
    this._lastResult = null;
  }
}
