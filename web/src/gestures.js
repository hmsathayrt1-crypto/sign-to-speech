// Easy gestures: everyday handshapes anyone can make (👍 ✋ 🤟 ...), read by
// rule from one hand's features (handshape.js), so they need no training and
// work for anybody. Each gesture has a default phrase (lexicon.json) the user can change.

import { pt } from './handshape.js';
import lexicon from './lexicon.json' with { type: 'json' };

export const GESTURES = [
  { key: 'hello', emoji: '✋', how: 'كف مفتوحة ثابتة، الأصابع للأعلى' },
  { key: 'bye', emoji: '👋', how: 'لوّح بكفك المفتوحة يميناً ويساراً' },
  { key: 'love', emoji: '🤟', how: 'الإبهام والسبابة والخنصر مفتوحة' },
  { key: 'yes', emoji: '👍', how: 'الإبهام للأعلى' },
  { key: 'no', emoji: '👎', how: 'الإبهام للأسفل' },
  { key: 'ok', emoji: '👌', how: 'الإبهام يلمس السبابة، والباقي مفتوح' },
  { key: 'thanks', emoji: '✌️', how: 'السبابة والوسطى مفتوحتان ومتباعدتان' },
  { key: 'wait', emoji: '☝️', how: 'السبابة وحدها للأعلى' },
  { key: 'call', emoji: '🤙', how: 'الإبهام والخنصر مفتوحان' },
].map((g) => ({ ...g, phrase: lexicon.gestures[g.key] }));

const FINGERS = [
  [5, 6, 7, 8], // index
  [9, 10, 11, 12], // middle
  [13, 14, 15, 16], // ring
  [17, 18, 19, 20], // pinky
];

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (v) => Math.hypot(v[0], v[1], v[2]);
const dist = (a, b) => len(sub(a, b));
const cos = (u, v) => (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (len(u) * len(v) || 1);

/** 1 extended, 0 curled, 0.5 in between. */
function fingerState(f, [mcp, pip, dip, tip]) {
  const [m, p, d, t] = [pt(f, mcp), pt(f, pip), pt(f, dip), pt(f, tip)];
  const w = pt(f, 0);
  const straight = cos(sub(p, m), sub(t, p));
  const reach = dist(t, w) / (dist(p, w) || 1);
  if (straight > 0.75 && reach > 1.25) return 1;
  if (straight < 0.35 || reach < 1.05) return 0;
  return 0.5;
}

// Measured on ArASL2018: the thumb tip's distance from the ring knuckle
// separates an open thumb (ا، ي، ل: 1.1–1.9 hand units) from a tucked one
// (ص، ف، س: 0.5–0.85) far better than its own joint angles, which MediaPipe
// often gets wrong when the thumb points at the camera.
function thumbState(f) {
  const away = dist(pt(f, 4), pt(f, 13)) / (dist(pt(f, 0), pt(f, 9)) || 1);
  if (away > 1.0) return 1;
  if (away < 0.85) return 0;
  return 0.5;
}

/** Finger states [thumb, index, middle, ring, pinky]. */
export function fingers(f) {
  return [thumbState(f), ...FINGERS.map((j) => fingerState(f, j))];
}

// A half-bent finger counts as folded, never as open: a fold that MediaPipe
// sees half-way should not block a gesture, and an open finger must be clear.
const is = (states, pattern) =>
  pattern.every((want, i) => want === null || (want === 1 ? states[i] === 1 : states[i] < 1));

/**
 * The gesture a single frame shows, or null. Waving ('bye') needs motion and
 * is detected by the caller from a run of 'hello' frames.
 * @param {Float32Array} f  handFeatures()
 */
export function gestureOf(f) {
  const s = fingers(f);
  const up = (tip, base) => pt(f, tip)[1] - pt(f, base)[1]; // negative = up
  // The thumb is not checked: whether it sticks out barely shows on camera.
  if (is(s, [null, 1, 1, 1, 1]) && up(12, 0) < -1.2) return 'hello';
  if (is(s, [null, null, 1, 1, 1]) && dist(pt(f, 4), pt(f, 8)) < 0.35) return 'ok';
  if (is(s, [1, 1, 0, 0, 1])) return 'love';
  if (is(s, [1, 0, 0, 0, 1])) return 'call';
  if (is(s, [null, 1, 1, 0, 0]) && s[0] !== 1 && dist(pt(f, 8), pt(f, 12)) > 0.45) return 'thanks';
  if (is(s, [null, 1, 0, 0, 0]) && s[0] !== 1 && up(8, 5) < -0.6) return 'wait';
  if (is(s, [1, 0, 0, 0, 0])) {
    const dy = up(4, 2);
    const dx = Math.abs(pt(f, 4)[0] - pt(f, 2)[0]);
    if (dy < -0.4 && -dy > dx) return 'yes';
    if (dy > 0.4 && dy > dx) return 'no';
  }
  return null;
}
