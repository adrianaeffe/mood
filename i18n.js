/* ============================================================
   Digital Mood Ring — IT / EN translations
   Concept and instructions by Adriana Fiume.
   ============================================================ */

export const STRINGS = {
  en: {
    startSub: "clean the veil of paper with your hand — the aura beneath mirrors your mood",
    tapToBegin: "Tap to begin",
    starting: "Starting...",
    privacy:
      "Your camera stays on your device. Hand tracking runs locally in your browser — nothing is recorded or uploaded.",
    retry: "Retry",
    continueMouse: "Continue with mouse",
    hintShowHand: "Show your hand to the camera",
    regrowLabel: "Veil regrow",
    guideTitle: "Gesture Guide",
    closeGuide: "Close guide (Esc)",

    emotions: {
      calm: "calm",
      tension: "tension",
      anxiety: "excitement",
      grounding: "grounding",
    },

    guide: {
      calm: {
        name: "Calm",
        cue: "slow, open hand",
        desc: "Deep blues & teals, slow breathing waves",
      },
      tension: {
        name: "Tension",
        cue: "clenched fist",
        desc: "Crimson & orange, sharp spiky pulse",
      },
      anxiety: {
        name: "Excitement",
        cue: "fast, erratic wave",
        desc: "Vivid cycling hues, sparks & ripples",
      },
      grounding: {
        name: "Grounding",
        cue: "still, cupped hands",
        desc: "Warm amber glow & floating dust (1 curled hand works too)",
      },
      brushHtml: "<strong>Two hands:</strong> bring fingertips close for elemental aura arcs · distance scales brush",
      keysHtml:
        "<strong>Shortcuts:</strong> <kbd>V</kbd> camera veil &middot; <kbd>H</kbd> hand skeleton &middot; <kbd>1–4</kbd> moods &middot; <kbd>R</kbd> reset &middot; <kbd>D</kbd> debug",
      mouseHtml:
        "<strong>Mouse:</strong> move &middot; <kbd>Shift</kbd>+move = 2 hands &middot; hold = fist &middot; dbl-click = cupped &middot; wheel = size",
    },

    titles: {
      palette: "Aura tint",
      auto: "Auto — emotion-driven colors",
      blue: "Blue",
      pink: "Pink",
      yellow: "Yellow",
      orangeRed: "Orange-red",
      blackGrey: "Black / grey",
      help: "Gesture cheatsheet (?)",
      skeleton: "Toggle hand constellation (H)",
      veilMode: "Use camera instead of paper veil (V)",
      preview: "Toggle camera preview (P)",
      label: "Toggle emotion label (L)",
      regrow: "Veil regrow speed ([ / ])",
      reset: "Re-cover the veil (R)",
      fullscreen: "Fullscreen (F)",
      sound: "Sound on/off (S)",
    },

    errors: {
      "insecure-context":
        "Camera access requires localhost or HTTPS. Open this page through a local server (e.g. npx serve) or continue with mouse mode.",
      "permission-denied":
        "Camera permission was denied. Allow camera access in your browser's address bar and try again — your video stays strictly on your device.",
      "no-camera":
        "No camera was found on this device. Connect a webcam and retry, or try the interactive mouse mode.",
      "camera-in-use":
        "Your camera appears to be in use by another app. Close the other app and tap Retry.",
      "camera-error":
        "Could not start the camera. Check permissions or continue with mouse mode.",
      "model-failed":
        "The hand-tracking model failed to load. Check your internet connection and tap Retry, or continue with mouse mode.",
      generic: "Something went wrong starting the camera. Please retry.",
    },
  },

  it: {
    startSub: "pulisci il velo di carta con la mano — l'aura sotto riflette il tuo stato d'animo",
    tapToBegin: "Tocca per iniziare",
    starting: "Avvio...",
    privacy:
      "La fotocamera resta sul tuo dispositivo. Il tracciamento della mano avviene in locale nel browser — nulla viene registrato o inviato.",
    retry: "Riprova",
    continueMouse: "Continua con il mouse",
    hintShowHand: "Mostra la mano alla fotocamera",
    regrowLabel: "Ricrescita velo",
    guideTitle: "Guida ai Gesti",
    closeGuide: "Chiudi guida (Esc)",

    emotions: {
      calm: "calma",
      tension: "tensione",
      anxiety: "eccitazione",
      grounding: "radicamento",
    },

    guide: {
      calm: {
        name: "Calma",
        cue: "mano aperta e lenta",
        desc: "Blu profondi e verde acqua, onde lente come un respiro",
      },
      tension: {
        name: "Tensione",
        cue: "pugno chiuso",
        desc: "Rosso e arancio, bordi spigolosi e battito rapido",
      },
      anxiety: {
        name: "Eccitazione",
        cue: "movimento rapido e irregolare",
        desc: "Colori vividi in ciclo, scintille e increspature",
      },
      grounding: {
        name: "Radicamento",
        cue: "mani a coppa ferme",
        desc: "Luce calda ambrata e pulviscolo dorato (vale anche con 1 mano)",
      },
      brushHtml: "<strong>Due mani:</strong> avvicina le punte delle dita per archi elementali · distanza = pennello",
      keysHtml:
        "<strong>Tasti:</strong> <kbd>V</kbd> velo camera &middot; <kbd>H</kbd> scheletro &middot; <kbd>1–4</kbd> emozioni &middot; <kbd>R</kbd> ripristina &middot; <kbd>D</kbd> debug",
      mouseHtml:
        "<strong>Mouse:</strong> muovi &middot; <kbd>Shift</kbd>+muovi = 2 mani &middot; tieni = pugno &middot; doppio clic = coppa &middot; rotella = misura",
    },

    titles: {
      palette: "Tinta aura",
      auto: "Auto — colori guidati dalle emozioni",
      blue: "Blu",
      pink: "Rosa",
      yellow: "Giallo",
      orangeRed: "Rosso-arancio",
      blackGrey: "Nero / grigio",
      help: "Guida ai gesti (?)",
      skeleton: "Mostra/nascondi costellazione mano (H)",
      veilMode: "Usa la fotocamera al posto del velo di carta (V)",
      preview: "Mostra/nascondi anteprima camera (P)",
      label: "Mostra/nascondi etichetta emozione (L)",
      regrow: "Velocità ricrescita velo ([ / ])",
      reset: "Ricopri il velo (R)",
      fullscreen: "Schermo intero (F)",
      sound: "Audio on/off (S)",
    },

    errors: {
      "insecure-context":
        "L'accesso alla fotocamera richiede localhost o HTTPS. Apri questa pagina da un server locale (es. npx serve) oppure continua con il mouse.",
      "permission-denied":
        "Permesso fotocamera negato. Consenti l'accesso nella barra degli indirizzi del browser e riprova — il video resta esclusivamente sul tuo dispositivo.",
      "no-camera":
        "Nessuna fotocamera rilevata su questo dispositivo. Collegala e riprova, oppure usa la modalità mouse.",
      "camera-in-use":
        "La fotocamera sembra essere usata da un'altra app. Chiudi l'altra app e premi Riprova.",
      "camera-error":
        "Impossibile avviare la fotocamera. Controlla i permessi oppure continua con il mouse.",
      "model-failed":
        "Impossibile caricare il modello di tracciamento mano. Controlla la connessione internet e riprova, oppure continua con il mouse.",
      generic: "Qualcosa è andato storto nell'avvio della fotocamera. Riprova.",
    },
  },
};

const STORAGE_KEY = "dmr_lang";

export function getInitialLang() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "it" || saved === "en") return saved;
  } catch {
    /* ignore storage errors */
  }
  return "en";
}

export function saveLang(lang) {
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    /* ignore storage errors */
  }
}

export function getStrings(lang) {
  return STRINGS[lang === "it" ? "it" : "en"];
}
