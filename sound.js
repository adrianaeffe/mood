/* ============================================================
   Digital Mood Ring — generative scale-based harmony engine
   Concept and instructions by Adriana Fiume.

   Muted by default until the user toggles the sound button (S).
   100% Web Audio synthesis — zero external audio files.

   Each emotion inhabits its own musical scale, chord voicing,
   timbre, and rhythmic phrasing:
     - Calm / Peace        : D Lydian Pentatonic / Maj9 (floating, oceanic)
     - Tension / Anger     : C# Phrygian / Locrian (taut b2 & tritone friction)
     - Anxiety / Excitement: F# Whole-Tone / Lydian Aug (electric, sparkling)
     - Comfort / Grounding : F Major Pentatonic / Add9 (warm hearth open 5ths)

   Signal chain:
     5-voice morphing harmonic pad + gesture-steered melodic voices
     + tactile paper-brush whisper -> warm stereo ping-pong delay
     + procedural algorithmic hall reverb -> soft limiter/compressor.
   ============================================================ */

function midiToHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Per-mood harmonic definitions:
 *   pad     : 5 MIDI notes [sub, root, 5th/color, 3rd/tension, upper shimmer]
 *   scale   : MIDI scale degrees spanning ~2.5 octaves for generative voices
 *   cutoff  : base pad low-pass filter cutoff (Hz)
 *   q       : filter resonance
 *   breathHz: subtle filter LFO rate matching the visual breathing/pulse cycle
 *   voice   : melodic timbre settings
 */
const MOOD_MUSIC = {
  calm: {
    name: "D Lydian Maj9",
    // D2, A2, E3, F#3, C#4
    pad: [38, 45, 52, 54, 61],
    // D Lydian pentatonic + maj7: D, E, F#, A, B, C# across registers
    scale: [50, 52, 54, 57, 59, 61, 62, 64, 66, 69, 71, 73, 74, 76, 78, 81],
    cutoff: 520,
    q: 0.7,
    breathHz: 0.18, // ~5.5s calm breath
    intervalMin: 1.5,
    intervalMax: 2.9,
    wave: "sine",
    overtoneRatio: 2,
    overtoneGain: 0.16,
    attack: 0.08,
    decay: 2.6,
    reverbSend: 0.78,
    delaySend: 0.42,
    gain: 0.095,
  },
  tension: {
    name: "C# Phrygian / Locrian",
    // C#2, G2 (tritone), D3 (b2), F3, G#3
    pad: [37, 43, 50, 53, 56],
    // C# Phrygian-Locrian dark intervals: C#, D, E, F, G, G#, A#
    scale: [49, 50, 52, 53, 55, 56, 58, 61, 62, 64, 65, 67, 68, 70, 73, 74],
    cutoff: 960,
    q: 2.1,
    breathHz: 0.83, // ~1.2s tense pulse
    intervalMin: 0.45,
    intervalMax: 0.95,
    wave: "sawtooth",
    overtoneRatio: 1.498, // slight gritty fifth / bowed tension
    overtoneGain: 0.28,
    attack: 0.02,
    decay: 0.75,
    reverbSend: 0.42,
    delaySend: 0.34,
    gain: 0.065,
  },
  anxiety: {
    name: "F# Whole-Tone",
    // F#2, C3 (tritone), E3, G#3, A#3
    pad: [42, 48, 52, 56, 58],
    // F# Whole-Tone: F#, G#, A#, C, D, E (kaleidoscopic, zero tonal gravity)
    scale: [54, 56, 58, 60, 62, 64, 66, 68, 70, 72, 74, 76, 78, 80, 82, 84],
    cutoff: 1350,
    q: 1.35,
    breathHz: 0.42,
    intervalMin: 0.14,
    intervalMax: 0.34,
    wave: "triangle",
    overtoneRatio: 3, // sparkling celesta harmonic
    overtoneGain: 0.24,
    attack: 0.008,
    decay: 0.58,
    reverbSend: 0.65,
    delaySend: 0.58,
    gain: 0.08,
  },
  grounding: {
    name: "F Major Pentatonic Add9",
    // F2, C3, G3, A3, C4 (warm hearth open fifths + add9)
    pad: [41, 48, 55, 57, 60],
    // F Major Pentatonic: F, G, A, C, D
    scale: [48, 50, 53, 55, 57, 60, 62, 65, 67, 69, 72, 74, 77, 79],
    cutoff: 420,
    q: 0.6,
    breathHz: 0.24, // ~4.2s ember glow
    intervalMin: 1.35,
    intervalMax: 2.5,
    wave: "sine",
    overtoneRatio: 2,
    overtoneGain: 0.12,
    attack: 0.11,
    decay: 2.9,
    reverbSend: 0.72,
    delaySend: 0.28,
    gain: 0.105,
  },
};

const MOOD_KEYS = ["calm", "tension", "anxiety", "grounding"];

export class AmbientSound {
  constructor() {
    this.enabled = false;
    this.ctx = null;

    // Master bus & spatial FX
    this.master = null;
    this.dryBus = null;
    this.reverbSend = null;
    this.delaySend = null;

    // 5-voice morphing harmonic pad
    this.padFilter = null;
    this.padLfo = null;
    this.padLfoGain = null;
    this.padVoices = []; // Array<{ oscA, oscB, gain }>

    // Tactile paper-brush whisper
    this.brushFilter = null;
    this.brushGain = null;

    // Cross-hand elemental arc shimmer / electric crackle bus
    this.arcFilter = null;
    this.arcNoiseGain = null;
    this.arcHumOsc = null;
    this.arcHumGain = null;
    this._arcChimeCooldown = 0;

    // Melodic phrasing state
    this._noteTimer = 0.6;
    this._lastScaleIdx = 6;
    this._stepDir = 1;
    this._chordBloomCooldown = 0;
    this._lastDominant = "calm";
    this._activeMelodicNodes = 0;

    // Reusable gesture telemetry snapshot
    this._dominantMood = "calm";
  }

  _init() {
    if (this.ctx) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;

    // 1. Master output chain: masterGain -> soft DynamicsCompressor -> destination
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -16;
    compressor.knee.value = 22;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.01;
    compressor.release.value = 0.25;
    compressor.connect(ctx.destination);

    const master = ctx.createGain();
    master.gain.value = 0.0001;
    master.connect(compressor);
    this.master = master;

    const dryBus = ctx.createGain();
    dryBus.gain.value = 0.85;
    dryBus.connect(master);
    this.dryBus = dryBus;

    // 2. Procedural lush hall reverb (ConvolverNode with smooth stereo IR)
    const reverbSend = ctx.createGain();
    reverbSend.gain.value = 0.55;
    const convolver = ctx.createConvolver();
    convolver.buffer = this._buildHallImpulse(ctx, 2.8, 2.6);
    const revTone = ctx.createBiquadFilter();
    revTone.type = "lowpass";
    revTone.frequency.value = 3400;
    const revOut = ctx.createGain();
    revOut.gain.value = 0.68;
    reverbSend.connect(convolver).connect(revTone).connect(revOut).connect(master);
    this.reverbSend = reverbSend;

    // 3. Warm stereo ping-pong delay for cascading crystalline chimes
    const delaySend = ctx.createGain();
    delaySend.gain.value = 0.35;
    const delayL = ctx.createDelay(1.0);
    const delayR = ctx.createDelay(1.0);
    delayL.delayTime.value = 0.34;
    delayR.delayTime.value = 0.51;

    const dampL = ctx.createBiquadFilter();
    dampL.type = "lowpass";
    dampL.frequency.value = 2100;
    const dampR = ctx.createBiquadFilter();
    dampR.type = "lowpass";
    dampR.frequency.value = 1850;

    const fbL = ctx.createGain();
    const fbR = ctx.createGain();
    fbL.gain.value = 0.34;
    fbR.gain.value = 0.34;

    const panL = this._createPanner(ctx, -0.62);
    const panR = this._createPanner(ctx, 0.62);
    const delayOut = ctx.createGain();
    delayOut.gain.value = 0.52;

    delaySend.connect(delayL);
    delayL.connect(dampL);
    dampL.connect(panL).connect(delayOut);
    dampL.connect(fbL).connect(delayR);

    delayR.connect(dampR);
    dampR.connect(panR).connect(delayOut);
    dampR.connect(fbR).connect(delayL);

    delayOut.connect(master);
    delayOut.connect(reverbSend);
    this.delaySend = delaySend;

    // 4. 5-Voice Morphing Harmonic Pad (sub + 4 rich detuned chord voices)
    const padFilter = ctx.createBiquadFilter();
    padFilter.type = "lowpass";
    padFilter.frequency.value = 520;
    padFilter.Q.value = 0.7;

    // Gentle high-pass keeps sub bass tidy on laptop speakers
    const padHp = ctx.createBiquadFilter();
    padHp.type = "highpass";
    padHp.frequency.value = 48;

    const padBus = ctx.createGain();
    padBus.gain.value = 0.52;
    padFilter.connect(padHp).connect(padBus);
    padBus.connect(dryBus);
    padBus.connect(reverbSend);
    this.padFilter = padFilter;

    // Breathing filter LFO
    const padLfo = ctx.createOscillator();
    padLfo.type = "sine";
    padLfo.frequency.value = 0.18;
    const padLfoGain = ctx.createGain();
    padLfoGain.gain.value = 90;
    padLfo.connect(padLfoGain).connect(padFilter.frequency);
    padLfo.start();
    this.padLfo = padLfo;
    this.padLfoGain = padLfoGain;

    // 5 voices: [sub, root, 5th/color, 3rd/tension, shimmer]
    const voiceSpecs = [
      { typeA: "sine",     typeB: null,       detune: 0,    gain: 0.30, pan:  0.00 },
      { typeA: "sine",     typeB: "triangle", detune: 3.5,  gain: 0.24, pan: -0.18 },
      { typeA: "triangle", typeB: "sine",     detune: -4.0, gain: 0.18, pan:  0.22 },
      { typeA: "sine",     typeB: "triangle", detune: 5.5,  gain: 0.15, pan: -0.34 },
      { typeA: "sine",     typeB: "sine",     detune: -6.5, gain: 0.11, pan:  0.38 },
    ];

    const calmPad = MOOD_MUSIC.calm.pad;
    this.padVoices = voiceSpecs.map((spec, idx) => {
      const hz = midiToHz(calmPad[idx]);
      const vGain = ctx.createGain();
      vGain.gain.value = spec.gain;
      const panner = this._createPanner(ctx, spec.pan);
      vGain.connect(panner).connect(padFilter);

      const oscA = ctx.createOscillator();
      oscA.type = spec.typeA;
      oscA.frequency.value = hz;
      oscA.detune.value = spec.detune;
      oscA.connect(vGain);
      oscA.start();

      let oscB = null;
      if (spec.typeB) {
        oscB = ctx.createOscillator();
        oscB.type = spec.typeB;
        oscB.frequency.value = hz;
        oscB.detune.value = -spec.detune;
        const bGain = ctx.createGain();
        bGain.gain.value = 0.55;
        oscB.connect(bGain).connect(vGain);
        oscB.start();
      }

      return { oscA, oscB, gain: vGain, baseGain: spec.gain };
    });

    // 5. Soft pink-noise paper-wipe brush whisper
    const bufLen = ctx.sampleRate * 2;
    const noiseBuf = ctx.createBuffer(1, bufLen, ctx.sampleRate);
    const ch = noiseBuf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < bufLen; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      ch[i] = (b0 + b1 + b2 + white * 0.02) * 0.42;
    }

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = noiseBuf;
    noiseSrc.loop = true;

    const brushFilter = ctx.createBiquadFilter();
    brushFilter.type = "bandpass";
    brushFilter.frequency.value = 950;
    brushFilter.Q.value = 0.95;

    const brushGain = ctx.createGain();
    brushGain.gain.value = 0.0001;

    noiseSrc.connect(brushFilter).connect(brushGain).connect(dryBus);
    brushGain.connect(reverbSend);
    noiseSrc.start();

    this.brushFilter = brushFilter;
    this.brushGain = brushGain;

    // 6. Cross-hand elemental fingertip arc shimmer / crackle layer
    //    Crisp high-frequency filtered noise (electric/plasma sizzle) + pure
    //    shimmer harmonic (calm aurora / grounding gold hum), routed into FX.
    const sparkBufLen = ctx.sampleRate * 2;
    const sparkBuf = ctx.createBuffer(1, sparkBufLen, ctx.sampleRate);
    const sCh = sparkBuf.getChannelData(0);
    for (let i = 0; i < sparkBufLen; i++) {
      // Sparse micro-impulse crackle mixed with soft air shimmer
      const r = Math.random();
      const impulse = r > 0.992 ? (Math.random() * 2 - 1) * 0.95 : (Math.random() * 2 - 1) * 0.14;
      sCh[i] = impulse;
    }

    const arcNoiseSrc = ctx.createBufferSource();
    arcNoiseSrc.buffer = sparkBuf;
    arcNoiseSrc.loop = true;

    const arcFilter = ctx.createBiquadFilter();
    arcFilter.type = "bandpass";
    arcFilter.frequency.value = 3400;
    arcFilter.Q.value = 2.6;

    const arcNoiseGain = ctx.createGain();
    arcNoiseGain.gain.value = 0.0001;

    arcNoiseSrc.connect(arcFilter).connect(arcNoiseGain);
    arcNoiseGain.connect(dryBus);
    arcNoiseGain.connect(reverbSend);
    arcNoiseSrc.start();

    const arcHumOsc = ctx.createOscillator();
    arcHumOsc.type = "sine";
    arcHumOsc.frequency.value = 587.33; // D5 shimmer anchor
    const arcHumGain = ctx.createGain();
    arcHumGain.gain.value = 0.0001;
    arcHumOsc.connect(arcHumGain);
    arcHumGain.connect(reverbSend);
    arcHumGain.connect(delaySend);
    arcHumOsc.start();

    this.arcFilter = arcFilter;
    this.arcNoiseGain = arcNoiseGain;
    this.arcHumOsc = arcHumOsc;
    this.arcHumGain = arcHumGain;
  }

  _createPanner(ctx, pan) {
    if (typeof ctx.createStereoPanner === "function") {
      const p = ctx.createStereoPanner();
      p.pan.value = clamp(pan, -1, 1);
      return p;
    }
    const g = ctx.createGain();
    g.gain.value = 1;
    return g;
  }

  /**
   * Generates a silky, dark-tailed stereo studio hall impulse response.
   * Uses a tiny soft fade-in and exponential low-pass damping so the
   * reverb sounds warm and acoustic rather than metallic.
   */
  _buildHallImpulse(ctx, durationSec, decayCurve) {
    const rate = ctx.sampleRate;
    const length = Math.max(1, Math.floor(rate * durationSec));
    const impulse = ctx.createBuffer(2, length, rate);

    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      let lp = 0;
      const fadeIn = Math.floor(rate * 0.025);
      for (let i = 0; i < length; i++) {
        const t = i / length;
        const env = Math.pow(1 - t, decayCurve) * (i < fadeIn ? i / fadeIn : 1);
        const white = Math.random() * 2 - 1;
        // Progressive high-frequency damping over the tail
        const coeff = 0.22 + (1 - t) * 0.45;
        lp += (white - lp) * coeff;
        data[i] = lp * env * 0.45;
      }
    }
    return impulse;
  }

  async setEnabled(on) {
    this.enabled = Boolean(on);
    if (this.enabled) {
      this._init();
      if (!this.ctx) {
        this.enabled = false;
        return false;
      }
      if (this.ctx.state === "suspended") {
        // Never block forever if autoplay policy pauses resume()
        this.ctx.resume().catch(() => {});
      }
      const now = this.ctx.currentTime;
      this.master.gain.setTargetAtTime(0.24, now, 0.35);
      this._noteTimer = 0.35;
    } else if (this.ctx && this.master) {
      const now = this.ctx.currentTime;
      this.master.gain.setTargetAtTime(0.0001, now, 0.25);
    }
    return this.enabled;
  }

  async toggle() {
    return this.setEnabled(!this.enabled);
  }

  getActiveScaleName() {
    return MOOD_MUSIC[this._dominantMood]?.name || MOOD_MUSIC.calm.name;
  }

  /**
   * Smoothly morphs the 5-voice chord pad, filter breathing, paper-brush
   * whisper, and scale-based melodic voices from live emotion weights + gestures.
   *
   * @param {number} dt          Delta seconds
   * @param {object} weights     { calm, tension, anxiety, grounding }
   * @param {number} handSpeed   Normalized palm speed
   * @param {object} [telemetry] Optional { x, y, openness, handCount }
   */
  update(dt, weights, handSpeed, telemetry = null) {
    // Track dominant mood even when muted so debug/UI can inspect scale name
    let dom = "calm";
    let bestW = -1;
    for (let i = 0; i < MOOD_KEYS.length; i++) {
      const k = MOOD_KEYS[i];
      if (weights[k] > bestW) {
        bestW = weights[k];
        dom = k;
      }
    }
    this._dominantMood = dom;

    if (!this.enabled || !this.ctx || this.ctx.state !== "running") return;

    const now = this.ctx.currentTime;
    const wc = weights.calm;
    const wt = weights.tension;
    const wa = weights.anxiety;
    const wg = weights.grounding;

    const handX = telemetry ? clamp(telemetry.x ?? 0.5, 0, 1) : 0.5;
    const handY = telemetry ? clamp(telemetry.y ?? 0.5, 0, 1) : 0.5;
    const openness = telemetry ? clamp(telemetry.openness ?? 0.75, 0, 1) : 0.75;
    const handCount = telemetry ? (telemetry.handCount ?? 0) : 0;

    // 1. Blend 5-voice chord frequencies smoothly across the 4 mood voicings
    //    Interpolate in MIDI (pitch-space) so glides stay musically natural
    for (let v = 0; v < this.padVoices.length; v++) {
      const midi =
        MOOD_MUSIC.calm.pad[v] * wc +
        MOOD_MUSIC.tension.pad[v] * wt +
        MOOD_MUSIC.anxiety.pad[v] * wa +
        MOOD_MUSIC.grounding.pad[v] * wg;
      const hz = midiToHz(midi);
      const voice = this.padVoices[v];
      voice.oscA.frequency.setTargetAtTime(hz, now, 0.55);
      if (voice.oscB) {
        voice.oscB.frequency.setTargetAtTime(hz, now, 0.55);
      }
      // Upper shimmer voice blooms softly when hand is open or grounding/calm
      const shimmerBoost = v === 4 ? (0.55 + openness * 0.65) : 1.0;
      voice.gain.gain.setTargetAtTime(voice.baseGain * shimmerBoost, now, 0.35);
    }

    // 2. Blend filter cutoff, resonance, and breathing LFO rate
    const baseCutoff =
      MOOD_MUSIC.calm.cutoff * wc +
      MOOD_MUSIC.tension.cutoff * wt +
      MOOD_MUSIC.anxiety.cutoff * wa +
      MOOD_MUSIC.grounding.cutoff * wg;
    // Open hand & higher vertical position gently brighten the harmonic wash
    const gestureBright = 0.78 + openness * 0.34 + (1 - handY) * 0.26;
    const targetCutoff = clamp(baseCutoff * gestureBright, 220, 2600);

    const targetQ =
      MOOD_MUSIC.calm.q * wc +
      MOOD_MUSIC.tension.q * wt +
      MOOD_MUSIC.anxiety.q * wa +
      MOOD_MUSIC.grounding.q * wg;

    const breathHz =
      MOOD_MUSIC.calm.breathHz * wc +
      MOOD_MUSIC.tension.breathHz * wt +
      MOOD_MUSIC.anxiety.breathHz * wa +
      MOOD_MUSIC.grounding.breathHz * wg;

    this.padFilter.frequency.setTargetAtTime(targetCutoff, now, 0.32);
    this.padFilter.Q.setTargetAtTime(targetQ, now, 0.32);
    this.padLfo.frequency.setTargetAtTime(breathHz, now, 0.4);
    this.padLfoGain.gain.setTargetAtTime(65 + wt * 210 + wa * 140, now, 0.35);

    // 3. Subtle paper-wipe brush whisper proportional to hand speed
    const brushLevel = Math.min(0.18, handSpeed * 0.24);
    this.brushGain.gain.setTargetAtTime(Math.max(0.0001, brushLevel), now, 0.08);
    this.brushFilter.frequency.setTargetAtTime(680 + Math.min(1450, handSpeed * 1250), now, 0.1);

    // 3b. Cross-hand elemental fingertip arc shimmer / crackle & spark chimes
    const arcIntensity = telemetry ? clamp(telemetry.arcIntensity ?? 0, 0, 1) : 0;
    const arcIgnited = Boolean(telemetry && telemetry.arcIgnited);
    const arcPan = telemetry ? clamp(((telemetry.arcPanX ?? 0.5) - 0.5) * 1.2, -0.85, 0.85) : 0;
    this._updateArcAudio(dt, now, weights, dom, arcIntensity, arcIgnited, arcPan);

    // 4. Mood-shift harmonic bloom: when the dominant mood changes, play a
    //    gentle 2-note interval introducing the new scale
    this._chordBloomCooldown = Math.max(0, this._chordBloomCooldown - dt);
    if (dom !== this._lastDominant && this._chordBloomCooldown <= 0) {
      this._lastDominant = dom;
      this._chordBloomCooldown = 1.4;
      this._playMoodTransitionChord(dom, handX);
    }

    // 5. Generative melodic scale notes steered by mood weights & hand gesture
    this._noteTimer -= dt;
    if (this._noteTimer <= 0) {
      const mood = this._pickWeightedMood(weights);
      const spec = MOOD_MUSIC[mood];

      // Play a scale note (and occasional gentle dyad on grounding / two hands)
      this._playScaleVoice(mood, handX, handY, handSpeed, openness);
      if (mood === "grounding" && handCount >= 2 && Math.random() < 0.55) {
        // Warm fifth / octave resonance when both hands are cupped
        this._playScaleVoice(mood, 1 - handX, clamp(handY + 0.18, 0, 1), handSpeed, openness, 0.14);
      }

      // Compute next phrase interval: faster hand speed accelerates the arpeggio softly
      const speedAccel = clamp(1 - handSpeed * 0.45, 0.42, 1.0);
      const span = spec.intervalMax - spec.intervalMin;
      const baseWait = spec.intervalMin + Math.random() * span;
      this._noteTimer = baseWait * speedAccel;
    }
  }

  _pickWeightedMood(weights) {
    let r = Math.random();
    for (let i = 0; i < MOOD_KEYS.length; i++) {
      const k = MOOD_KEYS[i];
      r -= weights[k];
      if (r <= 0) return k;
    }
    return this._dominantMood;
  }

  /**
   * Drives the continuous elemental arc shimmer/crackle and triggers
   * high-register in-scale spark chimes when cross-hand fingertips arc.
   */
  _updateArcAudio(dt, now, weights, dom, intensity, ignited, pan) {
    if (!this.arcNoiseGain || !this.arcHumGain) return;

    const wt = weights.tension;
    const wa = weights.anxiety;
    const wg = weights.grounding;
    const wc = weights.calm;

    // Electric crackle noise shines on excitement & tension, whispers softly on calm/grounding
    const crackleWeight = wa * 1.0 + wt * 0.85 + wc * 0.16 + wg * 0.12;
    const noiseTarget = intensity > 0.02 ? 0.0001 + intensity * 0.14 * crackleWeight : 0.0001;
    const filterHz = 2100 * wt + 4400 * wa + 3000 * wc + 1650 * wg;
    this.arcNoiseGain.gain.setTargetAtTime(noiseTarget, now, 0.055);
    this.arcFilter.frequency.setTargetAtTime(clamp(filterHz, 1200, 5600), now, 0.08);

    // Shimmer harmonic tone tracks the active mood's upper chord note
    const spec = MOOD_MUSIC[dom] || MOOD_MUSIC.calm;
    const highMidi = spec.pad[4] + 12;
    this.arcHumOsc.frequency.setTargetAtTime(midiToHz(highMidi), now, 0.18);
    const humWeight = wc * 0.85 + wg * 0.95 + wa * 0.65 + wt * 0.45;
    const humTarget = intensity > 0.02 ? 0.0001 + intensity * 0.055 * humWeight : 0.0001;
    this.arcHumGain.gain.setTargetAtTime(humTarget, now, 0.09);

    // Discrete electric shimmer chime on arc ignition or sustained strong arc
    this._arcChimeCooldown = Math.max(0, this._arcChimeCooldown - dt);
    if (intensity > 0.2 && (ignited || (intensity > 0.42 && this._arcChimeCooldown <= 0))) {
      this._playArcSpark(dom, intensity, pan, wa + wt);
      this._arcChimeCooldown = Math.max(0.16, 0.56 - intensity * 0.34);
    }
  }

  _playArcSpark(mood, intensity, pan, electricBias) {
    const spec = MOOD_MUSIC[mood] || MOOD_MUSIC.calm;
    const scale = spec.scale;
    // Pick a glistening upper-register note from the current mood's scale
    const topStart = Math.max(0, scale.length - 6);
    const idx = topStart + ((Math.random() * (scale.length - topStart)) | 0);
    const hz = midiToHz(scale[idx] + (mood === "tension" ? 0 : 12));

    const chimeSpec = {
      wave: "sine",
      overtoneRatio: mood === "anxiety" ? 3 : 2,
      overtoneGain: 0.22,
      attack: 0.006,
      decay: mood === "calm" || mood === "grounding" ? 1.15 : 0.42,
      reverbSend: 0.78,
      delaySend: 0.65,
      gain: 0.055,
    };
    this._triggerTone(hz, chimeSpec, pan, 0, 0.55 + intensity * 0.6);

    // Crisp micro-snap transient for plasma/lightning moods
    if (electricBias > 0.35 && this._activeMelodicNodes < 18) {
      const ctx = this.ctx;
      const start = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(2400 + Math.random() * 1800, start);
      osc.frequency.exponentialRampToValueAtTime(520, start + 0.032);
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, start);
      env.gain.linearRampToValueAtTime(0.032 * intensity * electricBias, start + 0.003);
      env.gain.exponentialRampToValueAtTime(0.0001, start + 0.035);
      const panner = this._createPanner(ctx, pan);
      osc.connect(env).connect(panner).connect(this.dryBus);
      panner.connect(this.reverbSend);
      this._activeMelodicNodes++;
      osc.onended = () => {
        this._activeMelodicNodes = Math.max(0, this._activeMelodicNodes - 1);
        try { osc.disconnect(); env.disconnect(); panner.disconnect(); } catch { /* ignore */ }
      };
      osc.start(start);
      osc.stop(start + 0.04);
    }
  }

  /**
   * Introduces a new mood's harmonic world with a soft root + color dyad.
   */
  _playMoodTransitionChord(mood, handX) {
    const spec = MOOD_MUSIC[mood];
    const scale = spec.scale;
    const pan = (handX - 0.5) * 0.7;
    this._triggerTone(midiToHz(scale[0] + 12), spec, pan - 0.2, 0, 0.75);
    this._triggerTone(midiToHz(scale[Math.min(scale.length - 1, 3)] + 12), spec, pan + 0.2, 0.16, 0.65);
  }

  /**
   * Selects a melodic pitch from the chosen mood's scale using musical
   * stepwise/arpeggio motion biased by the hand's vertical height (y).
   */
  _playScaleVoice(mood, handX, handY, handSpeed, openness, delayOffset = 0) {
    const spec = MOOD_MUSIC[mood];
    const scale = spec.scale;
    const maxIdx = scale.length - 1;

    // Vertical hand height maps naturally to register (top = high, bottom = warm low)
    const targetIdx = Math.round((1 - handY) * maxIdx);

    if (mood === "anxiety") {
      // Sparkling wide leaps across the whole-tone scale
      const leap = (Math.random() < 0.5 ? 1 : -1) * (2 + ((Math.random() * 4) | 0));
      this._lastScaleIdx = clamp(
        Math.round(this._lastScaleIdx * 0.45 + targetIdx * 0.55) + leap,
        2,
        maxIdx
      );
    } else if (mood === "tension") {
      // Taut semitone & tritone neighbor tension around lower/mid register
      const step = Math.random() < 0.65 ? (Math.random() < 0.5 ? 1 : -1) : 3;
      this._lastScaleIdx = clamp(
        Math.round(this._lastScaleIdx * 0.5 + targetIdx * 0.5) + step,
        0,
        Math.max(4, maxIdx - 2)
      );
    } else if (mood === "grounding") {
      // Warm gentle pull inward toward root / fifth stability
      const pull = targetIdx > this._lastScaleIdx ? 1 : targetIdx < this._lastScaleIdx ? -1 : 0;
      const step = Math.random() < 0.45 ? 0 : pull || (Math.random() < 0.5 ? 1 : -1);
      this._lastScaleIdx = clamp(this._lastScaleIdx + step, 0, maxIdx - 2);
    } else {
      // Calm: lyrical stepwise & third intervals gliding like ocean swells
      if (Math.random() < 0.28) this._stepDir = -this._stepDir;
      const step = this._stepDir * (Math.random() < 0.72 ? 1 : 2);
      const drift = Math.round(this._lastScaleIdx * 0.65 + targetIdx * 0.35) + step;
      this._lastScaleIdx = clamp(drift, 1, maxIdx);
    }

    const hz = midiToHz(scale[this._lastScaleIdx]);
    // Pan follows horizontal hand position with a touch of organic stereo width
    const pan = clamp((handX - 0.5) * 1.15 + (Math.random() - 0.5) * 0.35, -0.85, 0.85);
    const velScale = 0.72 + clamp(handSpeed * 0.45, 0, 0.4) + openness * 0.14;

    this._triggerTone(hz, spec, pan, delayOffset, velScale);
  }

  /**
   * Synthesizes a single polyphonic bell / harp / celesta / bowed tone
   * with an expressive harmonic overtone, soft filter envelope, stereo pan,
   * and reverb/delay sends. Caps simultaneous voices cleanly.
   */
  _triggerTone(hz, spec, pan, delayOffset, velScale) {
    if (this._activeMelodicNodes >= 18) return;
    const ctx = this.ctx;
    const start = ctx.currentTime + delayOffset;
    const attack = spec.attack;
    const decay = spec.decay;
    const stopAt = start + attack + decay + 0.08;

    const osc1 = ctx.createOscillator();
    osc1.type = spec.wave;
    osc1.frequency.setValueAtTime(hz, start);

    const osc2 = ctx.createOscillator();
    osc2.type = "sine";
    osc2.frequency.setValueAtTime(hz * spec.overtoneRatio, start);

    const g2 = ctx.createGain();
    g2.gain.value = spec.overtoneGain;

    // Per-note warm low-pass envelope (bright pluck that blooms smoothly darker)
    const noteFilter = ctx.createBiquadFilter();
    noteFilter.type = "lowpass";
    const peakCut = Math.min(7200, hz * (spec.wave === "sawtooth" ? 3.8 : 6.0));
    noteFilter.frequency.setValueAtTime(peakCut, start);
    noteFilter.frequency.exponentialRampToValueAtTime(Math.max(260, hz * 1.45), start + decay);

    const env = ctx.createGain();
    const peak = Math.max(0.002, spec.gain * velScale);
    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(peak, start + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, start + attack + decay);

    const panner = this._createPanner(ctx, pan);

    // Individual FX send taps
    const dryTap = ctx.createGain();
    dryTap.gain.value = 0.55;
    const revTap = ctx.createGain();
    revTap.gain.value = spec.reverbSend;
    const delTap = ctx.createGain();
    delTap.gain.value = spec.delaySend;

    osc1.connect(noteFilter);
    osc2.connect(g2).connect(noteFilter);
    noteFilter.connect(env).connect(panner);

    panner.connect(dryTap).connect(this.dryBus);
    panner.connect(revTap).connect(this.reverbSend);
    panner.connect(delTap).connect(this.delaySend);

    this._activeMelodicNodes++;
    osc1.onended = () => {
      this._activeMelodicNodes = Math.max(0, this._activeMelodicNodes - 1);
      try {
        osc1.disconnect();
        osc2.disconnect();
        noteFilter.disconnect();
        env.disconnect();
        panner.disconnect();
        dryTap.disconnect();
        revTap.disconnect();
        delTap.disconnect();
      } catch { /* ignore */ }
    };

    osc1.start(start);
    osc2.start(start);
    osc1.stop(stopAt);
    osc2.stop(stopAt);
  }
}
