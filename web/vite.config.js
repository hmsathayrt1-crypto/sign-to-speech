import { defineConfig } from 'vite';

export default defineConfig({
  // ONNX Runtime locates its wasm relative to itself; pre-bundling breaks that.
  optimizeDeps: { exclude: ['onnxruntime-web'] },
});
