import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

// Restrict lowlight's default 37-language bundle to the languages used in
// this quantum/systems portfolio so unused grammars (PHP, VB.NET, Perl,
// Objective-C, Arduino, etc.) are not shipped to the browser.
function trimHighlightGrammars(): Plugin {
  return {
    name: "trim-highlight-grammars",
    transform(_code, id) {
      if (id.endsWith("lowlight/lib/common.js")) {
        return {
          code: `
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import css from 'highlight.js/lib/languages/css';
import diff from 'highlight.js/lib/languages/diff';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import markdown from 'highlight.js/lib/languages/markdown';
import plaintext from 'highlight.js/lib/languages/plaintext';
import python from 'highlight.js/lib/languages/python';
import rust from 'highlight.js/lib/languages/rust';
import shell from 'highlight.js/lib/languages/shell';
import typescript from 'highlight.js/lib/languages/typescript';
import yaml from 'highlight.js/lib/languages/yaml';
export const grammars = { bash, c, cpp, css, diff, javascript, json, markdown, plaintext, python, rust, shell, typescript, yaml };
`,
          map: null,
        };
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), trimHighlightGrammars()],
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 550,
    rollupOptions: {
      output: {
        manualChunks(id) {
          // Rollup's shared CommonJS helper (used by React and by `extend` in the
          // markdown stack) would otherwise land in markdown-vendor, making every
          // page preload that 248 kB chunk just to import one tiny function.
          if (id.includes("commonjsHelpers")) {
            return "cjs-helpers";
          }
          if (id.includes("node_modules/three")) {
            return "three-vendor";
          }
          if (
            id.includes("node_modules/unified") ||
            id.includes("node_modules/remark-") ||
            id.includes("node_modules/rehype-") ||
            id.includes("node_modules/lowlight") ||
            id.includes("node_modules/highlight.js") ||
            id.includes("node_modules/micromark") ||
            id.includes("node_modules/mdast-") ||
            id.includes("node_modules/hast-")
          ) {
            return "markdown-vendor";
          }
        },
      },
    },
  },
});