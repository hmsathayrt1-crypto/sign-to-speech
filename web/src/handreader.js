// Reads static handshapes live: easy gestures (by rule), the user's own
// taught signs (nearest neighbour), or letters (a small network run in plain
// JS from /model/letters.bin). A shape counts once it is held still for a
// moment; then the hand must change or leave before it counts again.

import { HAND_DIM, handFeatures } from './handshape.js';
import { gestureOf } from './gestures.js';

const HOLD_MS = { easy: 550, letters: 650 };
const RELEASE_MS = 250; // a different shape this long unlocks the last one
const STILL = 0.35; // max wrist travel while holding, in hand sizes
const LETTER_MIN = 0.55;
const CUSTOM_MAX = 1.1; // max feature distance to a taught sample

// ---------- letters network ----------

let letterNet = null;

/** Loads the exported letter MLP (train_hands.py) once. */
export async function loadLetters() {
  if (letterNet) return letterNet;
  const [meta, buf] = await Promise.all([
    fetch('/model/letters.json').then((r) => r.json()),
    fetch('/model/letters.bin').then((r) => r.arrayBuffer()),
  ]);
  const all = new Float32Array(buf);
  let o = 0;
  const layers = meta.layers.map(([inp, out]) => {
    const w = all.subarray(o, (o += inp * out));
    const b = all.subarray(o, (o += out));
    return { inp, out, w, b };
  });
  letterNet = { letters: meta.letters, layers };
  return letterNet;
}

// erf by Abramowitz–Stegun 7.1.26, for PyTorch's exact GELU.
function erf(x) {
  const s = Math.sign(x);
  const a = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * a);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a);
  return s * y;
}

/** Letter probabilities for one feature vector. */
export function classifyLetter(net, x) {
  let h = x;
  net.layers.forEach(({ inp, out, w, b }, li) => {
    const y = new Float32Array(out);
    for (let j = 0; j < out; j++) {
      let s = b[j];
      const row = j * inp;
      for (let i = 0; i < inp; i++) s += w[row + i] * h[i];
      y[j] = li < net.layers.length - 1 ? 0.5 * s * (1 + erf(s / Math.SQRT2)) : s;
    }
    h = y;
  });
  const max = Math.max(...h);
  const e = h.map((v) => Math.exp(v - max));
  const sum = e.reduce((a, v) => a + v, 0);
  return e.map((v) => v / sum);
}

// ---------- taught signs ----------

const STORE = 'isharah.custom';

export function loadCustom() {
  try {
    return JSON.parse(localStorage.getItem(STORE) || '[]');
  } catch {
    return [];
  }
}

export function saveCustom(list) {
  try {
    localStorage.setItem(STORE, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

function nearestCustom(list, f) {
  let best = null;
  let bestD = Infinity;
  for (const sign of list) {
    for (const s of sign.samples) {
      let d = 0;
      for (let i = 3; i < HAND_DIM; i++) d += (s[i] - f[i]) ** 2;
      if (d < bestD) {
        bestD = d;
        best = sign;
      }
    }
  }
  return best && Math.sqrt(bestD) < CUSTOM_MAX ? best : null;
}

// ---------- reader ----------

/** The hand to read: the biggest one in view (nearest the camera). */
function mainHand(result, aspect) {
  let best = null;
  result.landmarks.forEach((hand, i) => {
    const size = Math.hypot((hand[9].x - hand[0].x) * aspect, hand[9].y - hand[0].y);
    if (!best || size > best.size) {
      best = { hand, size, right: result.handednesses[i]?.[0]?.categoryName === 'Right' };
    }
  });
  return best;
}

/**
 * @param {'easy' | 'letters'} mode
 * @param {{ net?: object, custom?: () => any[] }} opts
 */
export function createHandReader(mode, { net = null, custom = () => [] } = {}) {
  let candidate = null; // { key, since, x0, y0 }
  let locked = null; // last emitted key
  let otherSince = 0;
  let wave = []; // [t, x] of the wrist while the palm is open

  function labelOf(f) {
    if (mode === 'letters') {
      const probs = classifyLetter(net, f);
      let k = 0;
      for (let i = 1; i < probs.length; i++) if (probs[i] > probs[k]) k = i;
      return probs[k] >= LETTER_MIN ? { key: net.letters[k], prob: probs[k] } : null;
    }
    const own = nearestCustom(custom(), f);
    if (own) return { key: `c:${own.id}`, custom: own };
    const g = gestureOf(f);
    return g ? { key: g } : null;
  }

  return {
    /**
     * Feeds one frame. Returns { emit, candidate, progress, hand }: emit is
     * the label just counted, or null.
     */
    push(result, aspect, now) {
      const main = mainHand(result, aspect);
      if (!main) {
        candidate = null;
        locked = null;
        wave = [];
        return { emit: null, candidate: null, progress: 0, hand: false };
      }
      const f = handFeatures(main.hand, main.right, aspect);
      const label = labelOf(f);
      const x = main.hand[0].x * aspect / main.size;
      const y = main.hand[0].y / main.size;

      // Waving: the open palm swinging side to side.
      if (mode === 'easy' && label?.key === 'hello') {
        wave.push([now, x]);
        wave = wave.filter(([t]) => now - t < 1500);
        if (locked !== 'bye' && waved(wave)) {
          locked = 'bye';
          candidate = null;
          wave = [];
          return { emit: { key: 'bye' }, candidate: null, progress: 0, hand: true };
        }
      } else if (label?.key !== 'hello') {
        wave = [];
      }

      const key = label?.key ?? null;
      if (locked && key !== locked) {
        otherSince ||= now;
        if (now - otherSince >= RELEASE_MS) locked = null;
      } else {
        otherSince = 0;
      }
      if (!key || key === locked) {
        candidate = null;
        return { emit: null, candidate: null, progress: 0, hand: true };
      }
      if (!candidate || candidate.key !== key || Math.hypot(x - candidate.x0, y - candidate.y0) > STILL) {
        candidate = { ...label, since: now, x0: x, y0: y };
      }
      const progress = Math.min(1, (now - candidate.since) / HOLD_MS[mode]);
      if (progress >= 1 && (key !== 'hello' || wave.length < 2 || !moving(wave))) {
        locked = key;
        const emit = candidate;
        candidate = null;
        return { emit, candidate: null, progress: 0, hand: true };
      }
      return { emit: null, candidate, progress, hand: true };
    },
    reset() {
      candidate = null;
      locked = null;
      wave = [];
    },
    /** Feature vector of the main hand, for teaching a sign. */
    features(result, aspect) {
      const main = mainHand(result, aspect);
      return main ? handFeatures(main.hand, main.right, aspect) : null;
    },
  };
}

function moving(wave) {
  const xs = wave.map(([, x]) => x);
  return Math.max(...xs) - Math.min(...xs) > STILL;
}

/** At least two changes of direction, each swing wider than a third of the hand. */
function waved(wave) {
  let turns = 0;
  let dir = 0;
  let anchor = wave[0]?.[1];
  for (const [, x] of wave) {
    const d = x - anchor;
    if (Math.abs(d) < 0.3) continue;
    const s = Math.sign(d);
    if (dir && s !== dir) turns++;
    dir = s;
    anchor = x;
  }
  return turns >= 2;
}
