import { defineConfig } from "vite";

export default defineConfig({
  build: {
    outDir: "dist",
    emptyOutDir: false,
    target: "es2022",
    lib: {
      entry: "src/content/index.ts",
      name: "SilentRedactContent",
      formats: ["iife"],
      fileName: () => "content.js",
    },
  },
});
