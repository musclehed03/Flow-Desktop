import { defineConfig, type Plugin } from "vite";
import babel from "@rolldown/plugin-babel";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

/**
 * Emits the native tap AudioWorklet processor as its own compiled JS chunk
 * and rewrites src/lib/audio/nativeTapWorkletUrl.ts to point at it.
 *
 * Why this exists: `audioWorklet.addModule(new URL("./x.ts", import.meta.url))`
 * is NOT compiled by the build — the referenced .ts file is treated as a
 * generic asset (its extension even maps to the video/mp2t MIME type) and is
 * inlined as a `data:` URL carrying the raw TypeScript source, which no
 * browser can load as a worklet. So in build mode this plugin emits the
 * processor as a real JS entry chunk and replaces the URL module's contents
 * with that chunk's URL. Dev and tests keep the module's own form — the
 * source file's URL, which the dev server serves transpiled.
 */
function audioWorkletEntry(): Plugin {
  const PLACEHOLDER = "__FLOW_AUDIO_WORKLET_FILE__";
  let command: "build" | "serve" = "serve";
  let referenceId: string | undefined;

  return {
    name: "flow-audio-worklet-entry",
    enforce: "pre",
    configResolved(config) {
      command = config.command;
    },
    transform(_code, id) {
      if (command !== "build" || !id.endsWith("nativeTapWorkletUrl.ts")) return null;
      const entryPath = `${id.slice(0, id.lastIndexOf("/"))}/nativeTapProcessor.ts`;
      referenceId = this.emitFile({ type: "chunk", id: entryPath, name: "nativeTapProcessor" });
      return [
        `export const NATIVE_TAP_WORKLET_URL = new URL(${JSON.stringify(PLACEHOLDER)}, import.meta.url).href;`,
        `export default NATIVE_TAP_WORKLET_URL;`,
      ].join("\n");
    },
    generateBundle(_options, bundle) {
      if (!referenceId) return;
      const emitted = this.getFileName(referenceId).split("/").pop()!;
      for (const item of Object.values(bundle)) {
        if (item.type === "chunk" && item.code.includes(PLACEHOLDER)) {
          item.code = item.code.split(PLACEHOLDER).join(emitted);
        }
      }
    },
  };
}

// https://vite.dev/config/
export default defineConfig(async () => ({
  plugins: [
    audioWorkletEntry(),
    react(),
    // A pilot: only components that start with "use memo" are compiled. Everything else is
    // built exactly as before.
    babel({ presets: [reactCompilerPreset({ compilationMode: "annotation" })] }),
    tailwindcss(),
  ],

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
