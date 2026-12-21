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
  find, or version-skew against. Five thin Tauri commands
  (`native_audio_status`, `native_audio_devices`, `native_audio_open`,
  `native_audio_feed`, `native_audio_close`) expose it to the frontend.
- The brain is called by `src-tauri/src/services/track_analysis.rs`
  (bolt-on Step D): it measures per-track tempo and key into the
  transition metadata the crossfade planner consumes — see "Brain-fed
  transitions" below. The measured quality seal is a later bolt-on
  step, not current behavior.
- The frontend seam is unchanged from the original attach: the
  `outputEngines` registry (`src/lib/audio/outputEngine.ts`) is the only
  place an output path is picked, and `src/lib/audio/nativeAudio.ts`
  holds the session state and the `native` registration.

## What the native path is today

An output swap, not a native decode path. On Windows the hands open the
device WASAPI-exclusive and Flow feeds them PCM tapped from the WebAudio
graph (`nativeTapProcessor.ts`); the audio is still browser-decoded.
There is no native decode of Flow's stream sources.

Which backend the engine has is the engine's own answer, reported in its
capabilities as `output_backend` and carried through Flow's status
surface unchanged:

| Build | `output_backend` | `hardware_output_available` |
|---|---|---|
| Windows | `wasapi` | true |
| Linux with the `pipewire-backend` feature | `pipewire` | true |
| Anything else (including Flow's current Linux build) | `none` | false |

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

## Not built yet (do not describe as current)

- PipeWire output *proof* on a shipped build: the backend is enabled in
  Flow's Linux builds, but the Toshiba null-sink dynamic test on an
  installed AppImage (bolt-on Step F) is the proof gate, and it has not
  run yet.
- Native EQ routing through the hands, brain-verified EQ, and the
  measured quality seal (today the seal reads stream-format metadata
  only, and EQ on every path is Flow's WebAudio chain).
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
