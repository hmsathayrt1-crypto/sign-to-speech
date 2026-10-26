// Handshape features for static signs (letters, easy gestures).
// Must match training/handshape.py exactly.
//
// 21 hand landmarks in pixel proportions (x*W, y*H, z*W), relative to the
// wrist, in units of the wrist-to-middle-knuckle length, with left hands
// mirrored onto right ones. Orientation is kept: some letters differ only by
// where the hand points.

export const HAND_DIM = 63;

/**
 * @param {{x: number, y: number, z: number}[]} hand  MediaPipe landmarks
 * @param {boolean} right  MediaPipe's handedness says right
 * @param {number} aspect  frame width / height
 */
export function handFeatures(hand, right, aspect) {
  const sx = right ? aspect : -aspect;
  const w = hand[0];
  const m = hand[9];
  const scale = Math.hypot((m.x - w.x) * aspect, m.y - w.y) || 1;
  const out = new Float32Array(HAND_DIM);
  for (let i = 0; i < 21; i++) {
    const p = hand[i];
    out[i * 3] = ((p.x - w.x) * sx) / scale;
    out[i * 3 + 1] = (p.y - w.y) / scale;
    out[i * 3 + 2] = ((p.z - w.z) * aspect) / scale;
  }
  return out;
}

/** Point i of a feature vector. */
export const pt = (f, i) => [f[i * 3], f[i * 3 + 1], f[i * 3 + 2]];
