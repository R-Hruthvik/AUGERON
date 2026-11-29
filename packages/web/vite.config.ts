import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/** The upright faces the entry page and the first screen of the workbench render with. */
const CRITICAL_FONT = /ibm-plex-(serif|mono)-latin-(400|500|600)-normal-[\w-]+\.woff2$/;

/**
 * Preloads the critical web fonts in the built index.html. Without it the browser finds them only after the
 * CSS bundle parses, and the late swap from the fallback face shifted the entry page (Lighthouse CLS 0.186).
 * Hashed file names are known only at build time, so this runs on the bundle, not on a hand-written <link>.
 */
function preloadCriticalFonts(): Plugin {
  let base = "/";
  return {
    name: "augeron-preload-critical-fonts",
    apply: "build",
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml(_html, ctx) {
      const files = Object.keys(ctx.bundle ?? {})
        .filter((name) => CRITICAL_FONT.test(name))
        .sort();
      return files.map((file) => ({
        tag: "link",
        attrs: { rel: "preload", href: `${base}${file}`, as: "font", type: "font/woff2", crossorigin: "" },
        injectTo: "head" as const,
      }));
    },
  };
}

export default defineConfig({
  plugins: [react(), preloadCriticalFonts()],
  server: { host: "127.0.0.1", port: 5173 },
});
