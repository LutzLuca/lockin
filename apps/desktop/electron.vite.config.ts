import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";
import type { Plugin } from "vite";

const PACKAGED_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' lockin-sprite: data:; font-src 'self' data:; connect-src 'self' lockin-sprite:; object-src 'none'; base-uri 'self'";

function injectPackagedCsp(): Plugin {
  return {
    name: "lockin-packaged-csp",
    transformIndexHtml: {
      order: "post",
      handler(html, ctx) {
        if (ctx.server) return html;
        return {
          html,
          tags: [
            {
              tag: "meta",
              attrs: {
                "http-equiv": "Content-Security-Policy",
                content: PACKAGED_CSP,
              },
              injectTo: "head-prepend",
            },
          ],
        };
      },
    },
  };
}

export default defineConfig({
  main: {
    build: {
      externalizeDeps: false,
      outDir: "out/main",
    },
  },
  preload: {
    build: {
      externalizeDeps: false,
      outDir: "out/preload",
      rolldownOptions: {
        output: {
          format: "cjs",
          entryFileNames: "[name].cjs",
        },
      },
    },
  },
  renderer: {
    root: resolve(import.meta.dirname, "src/renderer"),
    build: {
      outDir: resolve(import.meta.dirname, "out/renderer"),
    },
    plugins: [react(), tailwindcss(), injectPackagedCsp()],
  },
});
