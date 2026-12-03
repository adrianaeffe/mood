/* ============================================================
   Digital Mood Ring — minimal UI controller
   Concept and instructions by Adriana Fiume.

   Wires the start screen, error states, right-edge palette dots,
   minimal control buttons, regrow-speed popover, emotion label
   cross-fade, hand hint, and debug panel.
   ============================================================ */

import { getInitialLang, saveLang, getStrings } from "./i18n.js";

export class UIController {
  constructor(handlers) {
    this.handlers = handlers;
    this.lang = getInitialLang();
    this._starting = false;
    this._lastErrorCode = null;
    this._lastErrorFallback = "";

    this.el = {
      langToggle: document.getElementById("langToggle"),
      start: document.getElementById("start"),
      startSub: document.querySelector("#start .sub"),
      startPrivacy: document.querySelector("#start .privacy"),
      beginBtn: document.getElementById("beginBtn"),
      startError: document.getElementById("startError"),
      errorMsg: document.getElementById("errorMsg"),
      retryBtn: document.getElementById("retryBtn"),
      mouseModeBtn: document.getElementById("mouseModeBtn"),
      camera: document.getElementById("camera"),
      palette: document.getElementById("palette"),
      btnHelp: document.getElementById("btnHelp"),
      btnCloseHelp: document.getElementById("btnCloseHelp"),
      cheatsheet: document.getElementById("cheatsheet"),
      cheatsheetTitle: document.querySelector("#cheatsheet .cs-head h2"),
      cheatsheetFoot: document.querySelector("#cheatsheet .cs-foot"),
      btnSkeleton: document.getElementById("btnSkeleton"),
      btnVeilMode: document.getElementById("btnVeilMode"),
      btnPreview: document.getElementById("btnPreview"),
      btnLabel: document.getElementById("btnLabel"),
      btnRegrow: document.getElementById("btnRegrow"),
      regrowPopover: document.getElementById("regrowPopover"),
      regrowLabel: document.getElementById("regrowLabel"),
      regrowRange: document.getElementById("regrowRange"),
      regrowValue: document.getElementById("regrowValue"),
      btnReset: document.getElementById("btnReset"),
      btnFullscreen: document.getElementById("btnFullscreen"),
      btnSound: document.getElementById("btnSound"),
      emotionLabel: document.getElementById("emotionLabel"),
      hint: document.getElementById("hint"),
      hintText: document.querySelector("#hint span"),
      debug: document.getElementById("debug"),
    };

    // Emotion cross-fade slots & cheatsheet rows
    this._labelSlots = Array.from(this.el.emotionLabel.querySelectorAll(".em-slot"));
    this._cheatRows = Array.from(this.el.cheatsheet.querySelectorAll(".cs-item"));
    this._activeSlot = 0;
    this._currentLabelText = "calm";
    this._currentEmotionKey = "calm";

    this.previewVisible = true;
    this.cameraVeil = false;
    this.skeletonVisible = true;
    this.cheatsheetOpen = false;
    this.cameraAvailable = false;
    this.labelVisible = true;
    this.debugVisible = false;
    this.started = false;

    // Hide camera-only controls until camera stream starts
    this.el.camera.classList.add("hidden");
    this.el.btnVeilMode.style.display = "none";
    this.el.btnLabel.classList.add("active");
    this.el.btnSkeleton.classList.add("active");

    this._bindEvents();
    this.applyLanguage(this.lang);
  }

  _bindEvents() {
    const { el, handlers } = this;

    el.langToggle.addEventListener("click", (e) => {
      e.stopPropagation();
      const btn = e.target.closest("button[data-lang]");
      if (btn) {
        this.setLanguage(btn.dataset.lang);
      } else {
        this.setLanguage(this.lang === "it" ? "en" : "it");
      }
    });

    el.beginBtn.addEventListener("click", () => handlers.onBegin?.());
    el.retryBtn.addEventListener("click", () => handlers.onRetry?.());
    el.mouseModeBtn.addEventListener("click", () => handlers.onMouseMode?.());

    // Palette dots (auto + 5 manual tint dots)
    el.palette.addEventListener("click", (e) => {
      const btn = e.target.closest(".dot");
      if (!btn) return;
      for (const d of el.palette.querySelectorAll(".dot")) {
        d.classList.toggle("sel", d === btn);
      }
      handlers.onTintChange?.(btn.dataset.color || null);
    });

    // Control bar buttons
    el.btnHelp.addEventListener("click", (e) => {
      e.stopPropagation();
      this.toggleCheatsheet();
    });
    el.btnCloseHelp.addEventListener("click", () => this.setCheatsheetOpen(false));
    el.cheatsheet.addEventListener("click", (e) => e.stopPropagation());
    el.btnSkeleton.addEventListener("click", () => this.toggleSkeleton());
    el.btnVeilMode.addEventListener("click", () => this.toggleCameraVeil());
    el.btnPreview.addEventListener("click", () => this.togglePreview());
    el.btnLabel.addEventListener("click", () => this.toggleLabel());
    el.btnReset.addEventListener("click", () => handlers.onResetVeil?.());
    el.btnFullscreen.addEventListener("click", () => this.toggleFullscreen());
    el.btnSound.addEventListener("click", () => handlers.onSoundToggle?.());

    // Regrow speed popover toggle + slider
    el.btnRegrow.addEventListener("click", (e) => {
      e.stopPropagation();
      const willOpen = el.regrowPopover.hidden;
      el.regrowPopover.hidden = !willOpen;
      el.btnRegrow.classList.toggle("active", willOpen);
    });

    el.regrowPopover.addEventListener("click", (e) => e.stopPropagation());
    document.addEventListener("click", () => {
      if (!el.regrowPopover.hidden) {
        el.regrowPopover.hidden = true;
        el.btnRegrow.classList.remove("active");
      }
    });

    el.regrowRange.addEventListener("input", () => {
      const sec = Number(el.regrowRange.value);
      this.setRegrowValue(sec);
      handlers.onRegrowChange?.(sec);
    });

    document.addEventListener("fullscreenchange", () => {
      el.btnFullscreen.classList.toggle("active", Boolean(document.fullscreenElement));
    });
  }

  setLanguage(lang) {
    const next = lang === "it" ? "it" : "en";
    if (next === this.lang) return;
    this.lang = next;
    saveLang(next);
    this.applyLanguage(next);
  }

  getEmotionLabel(emotionKey) {
    const s = getStrings(this.lang);
    return s.emotions[emotionKey] || s.emotions.calm;
  }

  applyLanguage(lang) {
    const s = getStrings(lang);
    const { el } = this;

    document.documentElement.lang = lang;

    // Update IT / EN button active states
    for (const btn of el.langToggle.querySelectorAll("button[data-lang]")) {
      const isAct = btn.dataset.lang === lang;
      btn.classList.toggle("active", isAct);
      btn.setAttribute("aria-pressed", String(isAct));
    }

    // Start screen copy
    el.startSub.textContent = s.startSub;
    el.startPrivacy.textContent = s.privacy;
    el.beginBtn.textContent = this._starting ? s.starting : s.tapToBegin;
    el.retryBtn.textContent = s.retry;
    el.mouseModeBtn.textContent = s.continueMouse;

    if (!el.startError.hidden) {
      el.errorMsg.textContent =
        (this._lastErrorCode && s.errors[this._lastErrorCode]) ||
        this._lastErrorFallback ||
        s.errors.generic;
    }

    // Hint, regrow popover & live emotion caption
    el.hintText.textContent = s.hintShowHand;
    el.regrowLabel.textContent = s.regrowLabel;

    // Gesture cheatsheet copy
    el.cheatsheetTitle.textContent = s.guideTitle;
    el.btnCloseHelp.title = s.closeGuide;
    el.btnCloseHelp.setAttribute("aria-label", s.closeGuide);

    for (const row of this._cheatRows) {
      const key = row.dataset.emotion;
      const item = s.guide[key];
      if (!item) continue;
      const strong = row.querySelector(".cs-copy strong");
      const desc = row.querySelector(".cs-copy span");
      if (strong) strong.innerHTML = `${item.name} <em>&mdash; ${item.cue}</em>`;
      if (desc) desc.textContent = item.desc;
    }

    if (el.cheatsheetFoot) {
      const lines = el.cheatsheetFoot.querySelectorAll("div");
      if (lines[0]) lines[0].innerHTML = s.guide.brushHtml;
      if (lines[1]) lines[1].innerHTML = s.guide.keysHtml;
      if (lines[2]) lines[2].innerHTML = s.guide.mouseHtml;
    }

    // Palette & control tooltips / aria-labels
    el.palette.title = s.titles.palette;
    const dotKeys = ["auto", "blue", "pink", "yellow", "orangeRed", "blackGrey"];
    const dots = el.palette.querySelectorAll(".dot");
    dots.forEach((dot, idx) => {
      const label = s.titles[dotKeys[idx]];
      if (label) {
        dot.title = label;
        dot.setAttribute("aria-label", label);
      }
    });

    const btnMap = [
      [el.btnHelp, s.titles.help],
      [el.btnSkeleton, s.titles.skeleton],
      [el.btnVeilMode, s.titles.veilMode],
      [el.btnPreview, s.titles.preview],
      [el.btnLabel, s.titles.label],
      [el.btnRegrow, s.titles.regrow],
      [el.btnReset, s.titles.reset],
      [el.btnFullscreen, s.titles.fullscreen],
      [el.btnSound, s.titles.sound],
    ];
    for (const [btn, text] of btnMap) {
      if (btn && text) {
        btn.title = text;
        btn.setAttribute("aria-label", text);
      }
    }

    // Update current bottom-center emotion caption cleanly without waiting for next state change
    const localizedEmotion = this.getEmotionLabel(this._currentEmotionKey);
    this._currentLabelText = localizedEmotion;
    if (this._labelSlots[this._activeSlot]) {
      this._labelSlots[this._activeSlot].textContent = localizedEmotion;
    }
  }

  setStarting() {
    this._starting = true;
    const s = getStrings(this.lang);
    this.el.beginBtn.disabled = true;
    this.el.beginBtn.textContent = s.starting;
    this.el.startError.hidden = true;
  }

  showError(errOrMessage, allowMouseFallback = true) {
    this._starting = false;
    const s = getStrings(this.lang);
    const code = typeof errOrMessage === "object" ? errOrMessage?.code : null;
    const fallback = typeof errOrMessage === "string" ? errOrMessage : errOrMessage?.message || "";
    this._lastErrorCode = code || null;
    this._lastErrorFallback = fallback;

    this.el.beginBtn.disabled = false;
    this.el.beginBtn.textContent = s.tapToBegin;
    this.el.errorMsg.textContent = (code && s.errors[code]) || fallback || s.errors.generic;
    this.el.mouseModeBtn.hidden = !allowMouseFallback;
    this.el.startError.hidden = false;
  }

  hideStartScreen() {
    this.started = true;
    this.el.start.classList.add("gone");
    if (this.labelVisible) {
      this.el.emotionLabel.classList.add("on");
    }
  }

  setCameraAvailable(available) {
    this.cameraAvailable = Boolean(available);
    this.el.btnVeilMode.style.display = available ? "" : "none";
    this.el.btnPreview.style.display = available ? "" : "none";
    if (!available && this.cameraVeil) {
      this.cameraVeil = false;
      document.body.classList.remove("camera-veil");
      this.el.btnVeilMode.classList.remove("active");
      this.handlers.onVeilModeChange?.("paper");
    }
    this._syncPreviewVisibility();
  }

  _syncPreviewVisibility() {
    // Hide the small corner thumbnail when full-screen camera veil is already active
    const showThumb = this.cameraAvailable && this.previewVisible && !this.cameraVeil;
    this.el.camera.classList.toggle("hidden", !showThumb);
    this.el.btnPreview.classList.toggle("active", showThumb);
    this.el.btnPreview.style.display =
      this.cameraAvailable && !this.cameraVeil ? "" : "none";
  }

  toggleSkeleton() {
    this.skeletonVisible = !this.skeletonVisible;
    this.el.btnSkeleton.classList.toggle("active", this.skeletonVisible);
    this.handlers.onSkeletonToggle?.(this.skeletonVisible);
  }

  toggleCheatsheet() {
    this.setCheatsheetOpen(!this.cheatsheetOpen);
  }

  setCheatsheetOpen(open) {
    this.cheatsheetOpen = Boolean(open);
    this.el.cheatsheet.hidden = !this.cheatsheetOpen;
    this.el.btnHelp.classList.toggle("active", this.cheatsheetOpen);
    this.el.btnHelp.setAttribute("aria-expanded", String(this.cheatsheetOpen));
    if (this.cheatsheetOpen) {
      this._syncCheatsheetLiveRow();
    }
  }

  /** Highlights the live detected emotion inside the Gesture Cheatsheet. */
  setActiveEmotionKey(emotionKey) {
    if (!emotionKey || emotionKey === this._currentEmotionKey) return;
    this._currentEmotionKey = emotionKey;
    if (this.cheatsheetOpen) {
      this._syncCheatsheetLiveRow();
    }
  }

  _syncCheatsheetLiveRow() {
    for (let i = 0; i < this._cheatRows.length; i++) {
      const row = this._cheatRows[i];
      row.classList.toggle("live", row.dataset.emotion === this._currentEmotionKey);
    }
  }

  toggleCameraVeil() {
    if (!this.cameraAvailable) return;
    this.cameraVeil = !this.cameraVeil;
    this.el.btnVeilMode.classList.toggle("active", this.cameraVeil);
    document.body.classList.toggle("camera-veil", this.cameraVeil);
    this._syncPreviewVisibility();
    this.handlers.onVeilModeChange?.(this.cameraVeil ? "camera" : "paper");
  }

  togglePreview() {
    if (!this.cameraAvailable || this.cameraVeil) return;
    this.previewVisible = !this.previewVisible;
    this._syncPreviewVisibility();
  }

  toggleLabel() {
    this.labelVisible = !this.labelVisible;
    this.el.btnLabel.classList.toggle("active", this.labelVisible);
    this.el.emotionLabel.classList.toggle("off", !this.labelVisible);
    if (this.labelVisible && this.started) {
      this.el.emotionLabel.classList.add("on");
    }
  }

  /** Cross-fades the bottom-center serif emotion caption smoothly. */
  setEmotionLabel(text) {
    if (!text || text === this._currentLabelText) return;
    this._currentLabelText = text;
    if (this._labelSlots.length < 2) {
      this.el.emotionLabel.textContent = text;
      return;
    }
    const nextSlot = 1 - this._activeSlot;
    this._labelSlots[nextSlot].textContent = text;
    this._labelSlots[nextSlot].classList.add("active");
    this._labelSlots[this._activeSlot].classList.remove("active");
    this._activeSlot = nextSlot;
  }

  setHintVisible(visible) {
    this.el.hint.classList.toggle("on", Boolean(visible && this.started));
  }

  setRegrowValue(seconds) {
    const val = Math.round(seconds);
    this.el.regrowRange.value = String(val);
    this.el.regrowValue.textContent = `${val}s`;
  }

  setSoundState(enabled) {
    this.el.btnSound.classList.toggle("muted", !enabled);
    this.el.btnSound.classList.toggle("active", Boolean(enabled));
  }

  async toggleFullscreen() {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Fullscreen may be blocked by iframe/browser policy; ignore quietly
    }
  }

  closePopovers() {
    if (!this.el.regrowPopover.hidden) {
      this.el.regrowPopover.hidden = true;
      this.el.btnRegrow.classList.remove("active");
    }
    if (this.cheatsheetOpen) {
      this.setCheatsheetOpen(false);
    }
  }

  toggleDebug() {
    this.debugVisible = !this.debugVisible;
    this.el.debug.hidden = !this.debugVisible;
    return this.debugVisible;
  }

  updateDebugText(text) {
    if (!this.debugVisible) return;
    this.el.debug.textContent = text;
  }
}
