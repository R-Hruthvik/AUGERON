import { createHash } from "node:crypto";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/** The upright faces the entry page and the first screen of the workbench render with. */
const CRITICAL_FONT = /ibm-plex-(serif|mono)-latin-(400|500|600)-normal-[\w-]+\.woff2$/;
const CSP_META = /\s*<meta http-equiv="Content-Security-Policy" content="([^"]*)" \/>/;

/**
 * Fails the build when an inline script in index.html has no hash in the Content-Security-Policy meta tag. The hash
 * is taken from the exact script text, so editing the theme script without updating the policy would block it.
 */
function checkInlineScriptHashes(): Plugin {
  return {
    name: "augeron-csp-inline-script-hash",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(html) {
        const policy = CSP_META.exec(html)?.[1];
        if (policy === undefined) throw new Error("index.html has no Content-Security-Policy meta tag.");
        for (const match of html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)) {
          const hash = `'sha256-${createHash("sha256").update(match[1] ?? "", "utf8").digest("base64")}'`;
          if (!policy.includes(hash)) {
            throw new Error(`The inline script hash ${hash} is missing from the Content-Security-Policy in index.html.`);
          }
        }
        return html;
      },
    },
  };
}

/**
 * The policy in index.html applies to the production build and to `vite preview`. The dev server injects an inline
 * React Refresh preamble that the policy would block, so dev serves index.html without the meta tag.
 */
function devWithoutCsp(): Plugin {
  return {
    name: "augeron-dev-without-csp",
    apply: "serve",
    transformIndexHtml(html) {
      return html.replace(CSP_META, "");
    },
  };
}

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
  plugins: [react(), preloadCriticalFonts(), checkInlineScriptHashes(), devWithoutCsp()],
  server: { host: "127.0.0.1", port: 5173, strictPort: true },
});
