// Copies the MediaPipe wasm runtime and downloads the Holistic and Hand models into
// public/mediapipe/, so the app serves them itself and no request leaves
// for a third-party CDN at runtime. (ONNX Runtime's wasm is bundled by Vite.)
import { cp, mkdir, stat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const outDir = `${root}public/mediapipe`;

// Pinned model versions. Training (training/) must extract landmarks with
// these same models so the features match what the browser produces.
const MODELS = {
  'holistic_landmarker.task':
    'https://storage.googleapis.com/mediapipe-models/holistic_landmarker/holistic_landmarker/float16/1/holistic_landmarker.task',
  'hand_landmarker.task':
    'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
};

await mkdir(outDir, { recursive: true });
await cp(`${root}node_modules/@mediapipe/tasks-vision/wasm`, `${outDir}/wasm`, { recursive: true });

for (const [name, url] of Object.entries(MODELS)) {
  const path = `${outDir}/${name}`;
  const exists = await stat(path).then((s) => s.size > 1_000_000, () => false);
  if (exists) continue;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Model download failed: ${res.status} ${url}`);
  await writeFile(path, Buffer.from(await res.arrayBuffer()));
  console.log(`Downloaded ${name}`);
}
