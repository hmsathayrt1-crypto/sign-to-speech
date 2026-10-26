// Turns the live stream of frame vectors into recognized sign words.
//
// A sign is the stretch of frames while a hand is raised above the resting
// line; when the hands come down (or leave the frame) the stretch is
// resampled to SEQ_LEN frames and classified by the ONNX model.
import * as ort from 'onnxruntime-web/wasm';
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import ortMjs from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';
import { FRAME_DIM, shoulders, wristHeights } from './features.js';
import lexicon from './lexicon.json' with { type: 'json' };

const SEQ_LEN = 32; // must match training/train.py
const SAMPLE_MS = 60; // keep ~15 frames per second, like the training data
const END_AFTER = 5; // inactive samples (~0.3 s) that end a sign
const MIN_FRAMES = 6;
const MAX_FRAMES = 75; // ~5 s; a longer stretch is cut and classified

export const CONFIDENT = 0.6;
export const UNSURE = 0.25;
// Below CONFIDENT the best guess is still said (the owner prefers a guess
// to being asked); below GUESS it is noise and nothing is said.
export const GUESS = 0.15;

// Explicit asset URLs: works both under Vite's dev server and in the build.
ort.env.wasm.wasmPaths = { wasm: ortWasm, mjs: ortMjs };
ort.env.wasm.numThreads = 1;

/**
 * A hand counts as signing when its wrist is above the resting line, set
 * just below the chest. Hands resting in the lap or out of frame do not.
 */
function isSigning(v) {
  const ys = wristHeights(v);
  if (ys.length === 0) return false;
  const s = shoulders(v);
  if (!s) return true;
  const rest = s.y + s.width * 1.3;
  return ys.some((y) => y < rest);
}

/** Nearest-frame resampling, identical to resample() in train.py. */
function resample(frames) {
  const out = new Float32Array(SEQ_LEN * FRAME_DIM);
  const n = frames.length;
  for (let i = 0; i < SEQ_LEN; i++) {
    // Python's np.round rounds halves to even; match it.
    const pos = (i * (n - 1)) / (SEQ_LEN - 1);
    let idx = Math.round(pos);
    if (Math.abs(pos - Math.trunc(pos) - 0.5) < 1e-9 && idx % 2 === 1) idx -= 1;
    out.set(frames[idx], i * FRAME_DIM);
  }
  return out;
}

export async function createRecognizer() {
  const [session, labels] = await Promise.all([
    ort.InferenceSession.create('/model/sign.onnx', { executionProviders: ['wasm'] }),
    fetch('/model/labels.json').then((r) => r.json()),
  ]);

  let frames = [];
  let inactive = 0;
  let lastSample = -Infinity;
  let busy = false;

  // Classes the model knows but the app no longer offers (removed from the
  // lexicon) never win; the rest are renormalized.
  const offered = labels.map((l) => String(l.id) in lexicon.signs);

  async function classify(seq) {
    const input = new ort.Tensor('float32', resample(seq), [1, SEQ_LEN, FRAME_DIM]);
    const { probs } = await session.run({ frames: input });
    const kept = Array.from(probs.data, (p, i) => (offered[i] ? p : 0));
    const total = kept.reduce((a, b) => a + b, 0) || 1;
    const ranked = kept.map((p, i) => ({ p: p / total, i }))
      .sort((a, b) => b.p - a.p)
      .slice(0, 3)
      .map(({ p, i }) => ({ id: labels[i].id, word: lexicon.signs[labels[i].id]?.word ?? labels[i].word, prob: p }));
    return ranked;
  }

  return {
    labels,
    classify,
    /** True while a sign is being captured. */
    get capturing() {
      return frames.length > 0;
    },
    /**
     * Feeds one frame. Resolves to the top-3 guesses when a sign ends,
     * otherwise to null.
     */
    async push(v, now) {
      if (now - lastSample < SAMPLE_MS) return null;
      lastSample = now;

      if (isSigning(v)) {
        frames.push(v);
        inactive = 0;
        if (frames.length < MAX_FRAMES) return null;
      } else if (frames.length > 0) {
        inactive += 1;
        frames.push(v);
        if (inactive < END_AFTER) return null;
      } else {
        return null;
      }

      // The trailing inactive frames are the hands coming down; drop them.
      const seq = frames.slice(0, frames.length - inactive);
      frames = [];
      inactive = 0;
      if (seq.length < MIN_FRAMES || busy) return null;
      busy = true;
      try {
        return await classify(seq);
      } finally {
        busy = false;
      }
    },
    reset() {
      frames = [];
      inactive = 0;
    },
  };
}
