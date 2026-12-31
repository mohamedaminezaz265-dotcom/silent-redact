import { defineConfig } from "vitest/config";
import { cpSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

function copyExtensionIcons() {
  return {
    name: "copy-extension-icons",
    closeBundle() {
      const outputIcons = resolve(process.cwd(), "dist/icons");
      mkdirSync(outputIcons, { recursive: true });
      cpSync(resolve(process.cwd(), "icons"), outputIcons, { recursive: true });
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [copyExtensionIcons()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    rollupOptions: {
      input: {
        background: "src/background/index.ts",
        sidepanel: "sidepanel.html",
        popup: "popup.html",
        options: "options.html",
        welcome: "welcome.html",
        checkoutSuccess: "checkout-success.html",
      },
      output: {
        entryFileNames: (chunk) =>
          chunk.name === "background"
            ? "background.js"
            : "assets/[name]-[hash].js",
      },
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
});
