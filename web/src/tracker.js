import { FilesetResolver, HolisticLandmarker } from '@mediapipe/tasks-vision';

const WASM_PATH = '/mediapipe/wasm';
const MODEL_PATH = '/mediapipe/holistic_landmarker.task';

/** Downloads the model with progress, so the board can show it. */
async function fetchModel(onProgress) {
  const res = await fetch(MODEL_PATH);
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

/**
 * Creates the Holistic landmarker. Tries the GPU first and falls back to
 * the CPU, since some phones and headless browsers have no usable WebGL.
 */
export async function createTracker(onProgress = () => {}) {
  const [fileset, model] = await Promise.all([
    FilesetResolver.forVisionTasks(WASM_PATH),
    fetchModel(onProgress),
  ]);
  for (const delegate of ['GPU', 'CPU']) {
    try {
      return await HolisticLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetBuffer: model, delegate },
        runningMode: 'VIDEO',
      });
    } catch (err) {
      if (delegate === 'CPU') throw err;
      console.warn('GPU delegate failed, falling back to CPU', err);
    }
  }
}

export { HolisticLandmarker };
