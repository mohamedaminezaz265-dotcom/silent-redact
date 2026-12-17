import { defineConfig } from "vite";

export default defineConfig({
  build: {
    target: "node20",
    outDir: "dist-cli",
    emptyOutDir: true,
    lib: { entry: "src/cliGuard/cli.ts", formats: ["es"], fileName: () => "index.js" },
    rollupOptions: { external: [/^node:/] },
  },
});
