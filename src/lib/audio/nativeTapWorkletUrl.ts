/**
 * URL of the native tap worklet module for `audioWorklet.addModule(...)`.
 *
 * Dev and tests: the processor source's own URL — the dev server transpiles
 * it on request. Production builds rewrite this module (the
 * audioWorkletEntry plugin in vite.config.ts) to the URL of the compiled JS
 * chunk the build emits for the processor: a bare
 * `new URL("./nativeTapProcessor.ts", import.meta.url)` is NOT compiled by
 * the build — it inlines the raw TypeScript source as a `data:` asset (with
 * a video/mp2t MIME type), which no browser can load as a worklet.
 */
export const NATIVE_TAP_WORKLET_URL = new URL("./nativeTapProcessor.ts", import.meta.url).href;

export default NATIVE_TAP_WORKLET_URL;
