import { FilesetResolver, HandLandmarker, HolisticLandmarker } from '@mediapipe/tasks-vision';

const WASM_PATH = '/mediapipe/wasm';

/** Downloads the model with progress, so the board can show it. */
async function fetchModel(path, onProgress) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`model ${res.status}`);
  const total = Number(res.headers.get('content-length')) || 0;
  const reader = res.body.getReader();
  const chunks = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    if (total) onProgress(loaded / total);
  }
  const buffer = new Uint8Array(loaded);
  let offset = 0;
  for (const c of chunks) {
    buffer.set(c, offset);
    offset += c.length;
  }
  return buffer;
}

/** Tries the GPU first and falls back to the CPU, since some phones and
 * headless browsers have no usable WebGL. */
async function create(Task, path, options, onProgress) {
  const [fileset, model] = await Promise.all([
    FilesetResolver.forVisionTasks(WASM_PATH),
    fetchModel(path, onProgress),
  ]);
  for (const delegate of ['GPU', 'CPU']) {
    try {
      return await Task.createFromOptions(fileset, {
        baseOptions: { modelAssetBuffer: model, delegate },
        runningMode: 'VIDEO',
        ...options,
      });
    } catch (err) {
      if (delegate === 'CPU') throw err;
      console.warn('GPU delegate failed, falling back to CPU', err);
    }
  }
}

/** Body, face and hands, for the KArSL word signs. */
export function createTracker(onProgress = () => {}) {
  return create(HolisticLandmarker, '/mediapipe/holistic_landmarker.task', {}, onProgress);
}

/** Hands only, for letters and easy gestures; works close to the camera. */
export function createHandTracker(onProgress = () => {}) {
  return create(HandLandmarker, '/mediapipe/hand_landmarker.task', { numHands: 2 }, onProgress);
}

export { HolisticLandmarker };
