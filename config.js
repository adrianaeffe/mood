/* ============================================================
   Digital Mood Ring — tweakable constants
   Concept and instructions by Adriana Fiume.

   Every number worth tuning lives here. See README.md for a
   table of "what to tweak for what feeling".
   ============================================================ */

export const CONFIG = {
  /* ---------- Hand tracking & brush ---------- */
  hand: {
    maxHands: 2,
    detectFps: 30,            // throttle MediaPipe detection to ~30 fps
    smoothing: 14,             // EMA rate (per second) for palm position
    palmSizeMin: 0.09,         // wrist→middle-MCP normalized distance = far hand
    palmSizeMax: 0.27,         //                                = close hand
    brushMin: 46,              // brush radius (CSS px) when hand is far
    brushMax: 170,             // brush radius (CSS px) when hand is close
    brushSmoothing: 5,         // EMA rate for brush size
  },

  /* ---------- Gesture → emotion mapping ---------- */
  gesture: {
    // openness = avg(tip→wrist)/palmSize remapped to 0..1
    opennessLow: 1.05,         // fingertip ratio at openness 0 (tight fist)
    opennessHigh: 1.85,        // fingertip ratio at openness 1 (wide open)
    fistEdge: 0.34,            // openness below this starts reading as a fist
    fistFloor: 0.10,           // openness below this = full fist (tension)
    speedStart: 0.30,          // palm speed (frame-units/s) where anxiety ramps up
    speedFull: 0.62,           // palm speed that means full anxiety
    erraticStart: 0.35,        // erraticness score where anxiety ramps up
    erraticFull: 0.70,         // erraticness score that means full anxiety
    erraticWindow: 0.6,        // seconds of velocity history analyzed
    stillSpeed: 0.07,          // below this speed counts as "still"
    stillTime: 0.5,            // seconds of stillness required for stillness=1
    cuppedOpennessCenter: 0.45,// openness that best reads as a cupped hand
    cuppedOpennessBand: 0.55,  // total width of the cupped openness band
    cuppedCurlEdge: 1.30,      // tip→MCP ratio below this counts as curled
    cuppedCurlFloor: 0.80,     // tip→MCP ratio at "fully curled inward"
    cuppedMaxSpeed: 0.14,      // cupped hands must be slower than this
    twoHandDist: 0.38,         // max distance between palms for a cupped pair
    emaAlpha: 10,              // EMA rate (per second) for global features
    debounceMs: 400,           // hysteresis: state must persist this long
    stateBlendTau: 0.9,        // seconds; visual weights ease toward target
    driftToCalmMs: 1500,       // no hand for this long → drift toward calm
  },

  /* ---------- Veil (the paper that gets cleaned) ---------- */
  veil: {
    dotSpacing: 15,            // CSS px between halftone dots
    maxDots: 9000,             // adaptive spacing keeps the grid under this
    regrowSeconds: 10,         // seconds for the paper to fully re-cover
    erasePerSample: 0.16,      // how hard each brush sample erases (per dot)
    feather: 0.45,             // fraction of brush radius with full strength
  },

  /* ---------- Aura (the painting beneath) ----------
     Per-state visual parameters, blended by the emotion weights.
     scale   : central blob radius as a fraction of min(w,h)
     amp     : noise displacement of the blob contour (relative)
     freq    : spatial noise frequency (high = spiky/angry lobes)
     poly    : 0 = smooth watercolor curves, 1 = angular polygon
     pulse   : breathing period in seconds
     drift   : how fast background blobs wander
     contrast: darkens the base, saturates layers
     jitter  : per-frame contour wobble (fraction of min dim)
     shake   : whole-painting vibration amplitude (px at 800px)
     sparkRate: sparks per second while anxious
     dustRate: floating dust motes per second while grounding
     hueSpeed: deg/s of hue cycling while anxious
     vignette, gather, coreGlow : lighting moods                          */
  aura: {
    blobCount: 5,
    sparkMax: 240,
    dustMax: 120,
    rippleMax: 8,
    grainAlpha: 0.055,
    states: {
      calm: {
        scale: 0.30, amp: 0.10, freq: 1.7, poly: 0.00, pulse: 5.5,
        drift: 0.35, contrast: 0.45, jitter: 0.000, shake: 0.0,
        sparkRate: 0, dustRate: 0, hueSpeed: 0,
        vignette: 0.10, gather: 0.00, coreGlow: 0.30,
      },
      tension: {
        scale: 0.16, amp: 0.46, freq: 9.0, poly: 0.85, pulse: 1.2,
        drift: 0.15, contrast: 0.90, jitter: 0.004, shake: 3.0,
        sparkRate: 0, dustRate: 0, hueSpeed: 0,
        vignette: 0.18, gather: 0.00, coreGlow: 0.45,
      },
      anxiety: {
        scale: 0.27, amp: 0.30, freq: 5.5, poly: 0.15, pulse: 2.6,
        drift: 0.95, contrast: 0.62, jitter: 0.006, shake: 1.2,
        sparkRate: 230, dustRate: 0, hueSpeed: 50,
        vignette: 0.12, gather: 0.00, coreGlow: 0.35,
      },
      grounding: {
        scale: 0.33, amp: 0.07, freq: 1.1, poly: 0.00, pulse: 4.2,
        drift: 0.12, contrast: 0.50, jitter: 0.000, shake: 0.0,
        sparkRate: 0, dustRate: 80, hueSpeed: 0,
        vignette: 0.45, gather: 0.85, coreGlow: 0.85,
      },
    },
  },

  /* ---------- Cross-hand fingertip aura arcs ---------- */
  arcs: {
    maxDistPx: 250,            // max CSS px between cross-hand fingertips to ignite an arc
    maxActivePairs: 5,         // max simultaneous cross-hand fingertip connections
    veilEraseRadius: 34,       // CSS px radius wiped along each active energy bridge
    veilEraseStrength: 0.52,   // how strongly the arc cleans the veil along the bridge
  },

  /* ---------- Quality ---------- */
  quality: {
    maxDpr: 2,                 // cap devicePixelRatio for performance
  },
};
