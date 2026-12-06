import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  worker: { format: "es" },
  // The default build of onnxruntime-web/wasm embeds its glue and makes Vite emit a second copy
  // of ort-wasm-simd-threaded.wasm. This one loads glue and wasm from public/onnx/ (wasmPaths).
  resolve: { conditions: ["onnxruntime-web-use-extern-wasm"] },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": "http://127.0.0.1:4321",
    },
  },
  build: {
    target: "es2022",
    rollupOptions: {
      output: {
        manualChunks: {
          react: ["react", "react-dom", "react-router-dom"],
          markdown: ["react-markdown", "remark-gfm"],
        },
      },
    },
  },
});
