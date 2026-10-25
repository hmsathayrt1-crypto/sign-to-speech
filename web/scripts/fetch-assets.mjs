// Copies the MediaPipe wasm runtime and downloads the Holistic model into
// public/mediapipe/, so the app serves them itself and no request leaves
// for a third-party CDN at runtime. (ONNX Runtime's wasm is bundled by Vite.)
import { cp, mkdir, stat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const outDir = `${root}public/mediapipe`;

// Pinned model version. Training (training/) must extract landmarks with
// this same model so the features match what the browser produces.
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/holistic_landmarker/holistic_landmarker/float16/1/holistic_landmarker.task';
const modelPath = `${outDir}/holistic_landmarker.task`;

await mkdir(outDir, { recursive: true });
await cp(`${root}node_modules/@mediapipe/tasks-vision/wasm`, `${outDir}/wasm`, { recursive: true });

const exists = await stat(modelPath).then((s) => s.size > 1_000_000, () => false);
if (!exists) {
  const res = await fetch(MODEL_URL);
  if (!res.ok) throw new Error(`Model download failed: ${res.status} ${MODEL_URL}`);
  await writeFile(modelPath, Buffer.from(await res.arrayBuffer()));
  console.log('Downloaded holistic_landmarker.task');
}
