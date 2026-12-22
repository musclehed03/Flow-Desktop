# Designer Core-Engine™ — the native engine attach

Status: **attached, as a pinned dependency** — the native engine is
Designer Core-Engine™, the assembly crate at
https://github.com/musclehed03/Designer-Core-Engine. Flow does not build
the engine; it pins the assembly by exact revision in
`src-tauri/Cargo.toml` and links it statically.

## What the assembly is

Designer Core-Engine™ contains no feature code of its own. It pins two
halves under one dependency:

| Half | Role | Pinned revision |
|---|---|---|
| Deviant Multimedia Engine™ (DME™) — the *hands* | EQ/gain application, crossfade and tempo execution, resampling, output | `1aacba3` |
| Deviant NomosLock™ — the *brain* | Analysis, measurement, decisions (tempo, key, spectrum, quality) | `bb8863b` (its v1.0.0 freeze) |

The assembly pin Flow carries is `ec6b99b` (Designer Core-Engine™ v0.1.0).
The attribution Flow reports at runtime is built from the assembly's own
revision constants, so it cannot drift from the pin.

## How Flow consumes it

- `src-tauri/src/services/native_audio.rs` calls the hands'
  `dae_*` FFI functions directly as Rust functions via
  `designer_core_engine::hands::ffi` — the rlib path, no DLL to ship,
  find, or version-skew against. Seven thin Tauri commands
  (`native_audio_status`, `native_audio_devices`, `native_audio_open`,
  `native_audio_feed`, `native_audio_close`, plus Step E's
  `native_audio_set_eq` and `native_audio_eq_status`, plus Step
  E-Auto's `native_audio_set_auto_eq_config`) expose it to the
  frontend.
- The brain is called by `src-tauri/src/services/track_analysis.rs`
  (bolt-on Step D): it measures per-track tempo and key into the
  transition metadata the crossfade planner consumes — see "Brain-fed
  transitions" below. It is also called by
  `src-tauri/src/services/native_eq.rs` (Step E): EQ verification and
  the measured quality seal — see "Verified native EQ + measured
  seal" below.
- The frontend seam is unchanged from the original attach: the
  `outputEngines` registry (`src/lib/audio/outputEngine.ts`) is the only
  place an output path is picked, and `src/lib/audio/nativeAudio.ts`
  holds the session state and the `native` registration.

## What the native path is today

An output swap, not a native decode path. On Windows the hands open the
device WASAPI-exclusive and Flow feeds them PCM tapped from the WebAudio
graph (`nativeTapProcessor.ts`); the audio is still browser-decoded.
There is no native decode of Flow's stream sources.

**Worklet loading (fixed after the Step F gate failure).** The Step F
null-sink test on the Toshiba found the native path could not start in
the production build: `ensureNativeTapGraph` died with "tap module
failed to load" on every track. Root cause, established from a local
production build: the old
`addModule(new URL("./nativeTapProcessor.ts", import.meta.url))` was
never compiled — the build treated the `.ts` file as a generic asset
(its extension maps to the `video/mp2t` MIME type) and inlined it as a
`data:` URL carrying the raw, uncompiled TypeScript source, which no
browser can load as an AudioWorklet module. The fix: a dedicated URL
module (`src/lib/audio/nativeTapWorkletUrl.ts`) whose production form
the `audioWorkletEntry` plugin in `vite.config.ts` rewrites to the URL
of a real compiled JS chunk the build emits for the processor (dev and
tests keep the source URL, which the dev server serves transpiled).
The processor's behavior, chunking (8192 frames), and message protocol
are unchanged. Verified in the production build output: the emitted
chunk is compiled JS containing `registerProcessor`, no `data:` URL
remains, and the full frontend test suite is green. The on-device gate
re-run — rebuild, reinstall on the Toshiba, and the null-sink dynamic
test — is still pending, so the native path is **not** yet described as
proven on-device.

**Feed backpressure (fixed after the tap-fix gate re-run).** With the
worklet loading, the Toshiba gate got further: the stream opened and
the tap fed it — then, ~2.5 s in, the app fell back with "Native output
unavailable — … queue full; retry after output consumes frames". A VM
diagnosis with the real PipeWire 1.0.5 + WirePlumber 0.4.17 and Flow's
exact open/feed sequence found the mechanism: the engine's feed queue
holds 2.0 s and drains only through the stream's process callback, which
runs only once the session manager links the stream — but the engine
reports the stream active at Paused, before any link. Flow's feed latch
counted the resulting "queue full" rejections as ordinary failures and,
at three consecutive strikes (~2.5 s after open), detached the tap and
closed the stream — destroying the very stream a slow link was about to
land on. The failure was self-sealing. The harness also proved a late
link (~5 s) recovers completely if the producer rides out the
backpressure. The fix is Flow-side, in `feedNative`: a "queue full"
rejection while the stream has **never yet consumed** is backpressure,
not a strike — the chunk is dropped (pre-link audio nothing could play;
the worklet keeps delivering fresh chunks) and nothing is surfaced to
the user. Consumption is read from the status each successful feed
already returns: `queued_frames` falling below an earlier peak, or any
`underrun_frames` / `pending_device_frames`, proves the output side ran.
The ride-out is bounded at 30 s after open; if it expires with zero
consumption, the existing 3-strike detach applies with the engine's
reason, and after first consumption all feed semantics are exactly as
before. Unit tests cover the ride-out, the mid-window consumption
handoff, and the window expiry. The on-device gate re-run with this fix
— including a `pw-dump` sampler running from the moment Direct mode
engages, to separate a slow link from a link that never comes — is
still pending, so the native path is still **not** described as proven
on-device.

Which backend the engine has is the engine's own answer, reported in its
capabilities as `output_backend` and carried through Flow's status
surface unchanged:

| Build | `output_backend` | `hardware_output_available` |
|---|---|---|
| Windows | `wasapi` | true |
| Linux with the `pipewire-backend` feature | `pipewire` | true |
| Anything else (a default-features build) | `none` | false |

Flow's Linux builds **do** enable `pipewire-backend`. The assembly crate
forwards no features, so the feature is switched on through a
target-gated direct dependency on the hands in `src-tauri/Cargo.toml` at
the same revision the assembly pins — Cargo feature unification turns it
on for the single shared crate instance the assembly re-exports. Other
platforms build the hands with default features, so a default-features
build anywhere still honestly reports no backend: every open fails with
the engine's reason and nothing ever opens a shared stream. Building the
Linux feature needs `libpipewire-0.3-dev`, `libspa-0.2-dev` and clang;
the release and acceptance workflows install them. Enabled-in-build is
not the same as proven-on-device: the shipped AppImage counts as proven
only after the Toshiba null-sink dynamic test and founder listen
(bolt-on Step F) — until then, do not describe PipeWire output as a
proven shipped feature.

The registry's activity predicate, decided with the PipeWire step: the
native engine counts as *playing* while its stream is open and carrying
audio (`nativeAudio.getState().engaged`), exclusive or not. PipeWire
output is never exclusive — the engine reports `exclusive: false` for it
by design — so `exclusiveMode` is reported separately and truthfully
alongside, and a PipeWire stream never borrows the WASAPI "exclusive"
claim. The open result carries `active` (a stream opened at all) as its
own field precisely so success is never read off `exclusive`.

## Brain-fed transitions (Step D)

`planCrossfade`'s phrase/tempo/Camelot logic finally has its producer.
`services/track_analysis.rs` runs the Deviant NomosLock™ brain over PCM
the app already has, through five Tauri commands
(`track_analysis_begin`, `track_analysis_feed`, `track_analysis_finish`,
`track_analysis_cached`, `track_analysis_cancel`), and the player store
populates `SongItem.transition` from the results — cached answers are
attached when a queue is built, and finished analyses patch the queue
items in place. Two feed routes:

- **Downloads / local media:** the frontend decodes the on-disk copy
  (WebAudio decode of the same loopback URL playback uses) and feeds it
  whole-track; the brain's offline full-track decision answers.
  Results persist per profile, abstentions included.
- **Streams:** a copy of the native tap's PCM feeds a streaming session
  while the track plays; the brain's decision layer answers from what
  was actually heard, cached for the process only.

Honesty rules, inherited from the brain's types: a BPM is reported
**only on a strict tempo lock** (a best-effort readout maps to no BPM,
by construction), the key only from a locked key decision, and
`downbeatSeconds`/`beatsPerPhrase` stay unset — brain v1.0.0 exposes no
downbeat time or phrase length, so the planner's documented defaults
apply rather than an invented number. A track the brain abstains on
keeps no transition and gets the plain timed fade, exactly as before.
Analysis is lazy and asynchronous; playback never waits on it. Wired
and unit/integration-tested on this branch; the founder listen (a queue
of known-BPM tracks audibly phrase-aligning, a key-clash pair taking
the short fade) happens on the Toshiba at bolt-on Step F.

## Verified native EQ + measured seal (Step E)

While the native path carries the audio, the user's EQ curve is
applied by the hands' own DSP stage — not by Flow's WebAudio `EqChain`:

- **Routing (E1).** `MusicAudioEngine.setEq` sends the curve to the
  engine through `native_audio_set_eq` → `dae_apply_eq_json`; the
  engine's feed path runs its `DspProcessor` over every fed block.
  Ownership is exclusive and tested: while native owns the path, the
  WebAudio chain is never applied (the tap graph bypasses it, and
  `setEq` routes to the engine only); when the native path detaches,
  the chain re-asserts the current stored curve; when a native stream
  opens, the stored curve is pushed to the engine. Per path, never
  both on the same samples. The WebAudio chain still serves the web
  path and video. Shelf Q is honored as stored on the native path —
  the WebAudio 1/√2 shelf distortion is gone there.
- **Verification (E2).** `services/native_eq.rs` keeps brain
  `SpectrumAnalyzer` windows around each curve change — the raw input
  and a mirror-`DspProcessor` copy of it (the same deterministic DSP
  the engine runs) — and runs the brain's `verify_eq_upgrade` against
  the analytic claim derived from the designed biquad coefficients.
  This is the Designer proof loop running live. The verdict
  (`verified` / `rejected` / `not_measured`, with reasons) rides in
  the native state. Sparse or sine-like content cannot reach the
  brain's confidence floor, so the verdict abstains as
  `not_measured` — never a failure, never a success. A flat curve has
  nothing to verify and also reports `not_measured`.
- **Measured seal (E3).** A third analyzer window measures the
  playing track's own audio; its `QualityReport` (spectral ceiling,
  lossy-origin classification, content rate, confidence) reaches the
  frontend as `measuredQuality` in the native state, and the quality
  seal consumes it: a confident lossy-origin measurement caps the
  tier at Top Lossy regardless of container/bitrate claims, and the
  measured ceiling shows in the metrics string. A fake-lossless
  upconvert is visible for the first time. Without a measurement, the
  seal behaves exactly as before, on stream-format metadata alone.

Wired and tested on this branch (Rust proof-loop gate in the service
tests: wet curve verifies, flat control rejected, sparse content
abstains; TS tests for the routing ownership and the seal's measured
cap). The founder A/B — same track, same curve, Flow-native EQ vs
EasyEffects on the Toshiba — is a bolt-on Step F gate and has **not**
run yet; do not describe native EQ as proven better than EasyEffects
until it has.

## Auto EQ (Step E-Auto)

Sonja's step, built on Step E's seam exactly as designed: a second
`EqCurveSource` (`src-tauri/src/services/auto_eq.rs`), not a second EQ
path. While the native path carries the audio and Auto EQ is on (the
`eq_auto_enabled` setting, default on), the brain generates a
corrective curve for each track from three inputs, and the EQ screen
says which ones were used:

- **Track** — the brain's own `suggest_auto_eq` over the same
  `SpectrumAnalyzer` window Step E's quality tracker already feeds
  (no second analyzer): the track's measured 31-band spectrum,
  corrected toward the brain's documented perceptual target, inside
  the brain's own limits (±12 dB per band, 3 dB adjacent steps).
- **Taste** — her target anchor (Sonja Mix lineage: a warm, gentle
  tilt), defined as editable anchor data in
  `src/lib/audio/autoEqProfiles.ts` and interpolated onto the 31
  bands by `src/lib/audio/autoEq.ts`.
- **Equipment** — a per-device compensation profile from the same data
  file, matched against the output device the native path is playing
  through (headphone/DAC class ~flat; laptop-speaker class with her
  harmonic fake-bass shape — sub-bass cut, 120–500 Hz lifted;
  Bluetooth-speaker and TV classes). An unmatched device contributes
  nothing, and the status never claims a device input that was not
  applied.

The combined gains become one peak per brain band center (Q ≈ 4.48,
the bands' own tiling) plus an auto preamp that takes back exactly the
largest boost, and the curve goes through Step E's apply + verify like
any other — a generated curve that fails verification surfaces as
rejected, not silently kept. Ownership follows the one-owner rule:
her manual curve wins the moment she sets one (the Auto status reads
`manual_override`), clearing it hands the EQ back, and her explicit
"let Auto EQ take over again" in the EQ panel hands it back at any
time via the config's takeover flag. Below the brain's confidence
floor the generator abstains — status `not_measured`, no curve, no
guess. Generation is per track, once the measurement window holds
~6 s, and never blocks playback.

Wired and tested on this branch (Rust generator + service gates:
caps/step limits, generate-and-verify on dense content, sparse
abstention, manual-wins/takeover, disable-reverts; TS gates: profile
matching incl. the CM01 near-flat and laptop harmonic shapes,
interpolation, config honesty for unknown devices). The founder A/B —
Auto EQ on/off, same track, on the Toshiba — is a bolt-on Step F gate
and has **not** run yet; do not describe Auto EQ as proven on-device
until it has.

## Not built yet (do not describe as current)

- PipeWire output *proof* on a shipped build: the backend is enabled in
  Flow's Linux builds, but the Toshiba null-sink dynamic test on an
  installed AppImage (bolt-on Step F) is the proof gate, and it has not
  run yet.
- Native decode of stream sources (no such API exists in the hands for
  Flow's sources).

## Rules that still stand

- No second output path, in Flow or anywhere else: the registry is the
  attach point.
- No relabelling anything bit-perfect. The engine reports what the
  device and the track actually support; lossy sources stay lossy, and
  the badge says so.
- Pin discipline: exact revisions only. Flow-shaped fixes live in Flow's
  service layer; the engine repos do not take Flow-shaped patches, and
  feature work belongs in the halves' home repos, never in the assembly.
- The assembly's crates appear in Settings > About > Open source notices
  (`src/lib/about/thirdPartyNotices.json`, regenerated by
  `scripts/generate-notices.mjs` after dependency changes).
