# Dollhouse Deviants Tuned — Roadmap

Living status list for Flow-Tube (Dollhouse Deviants Tuned fork). Stages: Idea → Coming soon → Being built → Shipped.

The nightly upstream-sync bot reads this file every run and flags any upstream change (or new upstream issue) that touches a listed item as a potential future conflict. That check is in the bot's SOPs (cron `flow-nightly-upstream-sync`, 2026-11-14).

Source: this file lives at the repo root (`ROADMAP.md`) on `deviants-tuned` in `musclehed03/Flow-Desktop`. Backup copy: this file, in the goal workspace (`workspace/goals/flow-tube-dollhouse-deviants-tuned-fork/files/ROADMAP.md`).

## Being built

- **Attach Designer Core-Engine™ as the native audio path** — the engine is now the Designer Core-Engine™ assembly (Deviant Multimedia Engine™ hands `1aacba3`, Deviant NomosLock™ brain `bb8863b`, assembly `ec6b99b`), pinned in `src-tauri/Cargo.toml` on the bolt-on branch since 2026-12-21; the seam reports the engine's own `output_backend` (WASAPI on Windows; PipeWire in Linux builds, where the hands' `pipewire-backend` feature is enabled — enabled in build, with the on-device proof still gated on the Toshiba dynamic test; a default-features build reports no backend, honestly). The 2026-11-14 WASAPI hardware test on the CM01 (exclusive mode confirmed, test tones heard) stands for the Windows path. Brain-fed crossfade transitions landed on this branch 2026-12-21 (Step D: the Deviant NomosLock™ brain measures per-track tempo/key into `SongItem.transition` — downloads/local media whole-track, streams tap-fed; strict-lock-only BPM, abstentions cached; founder listen still gated on the Toshiba at Step F). Verified native EQ + measured quality seal landed on this branch 2026-12-21 (Step E: while the native path carries audio, the hands' DSP applies the user's curve — shelf Q as stored, WebAudio chain bypassed, exactly one EQ owner per path — the Deviant NomosLock™ brain verifies the applied curve live via the Designer proof loop and measures the playing track for the seal, so a confident lossy-origin measurement caps a fake-lossless file at Top Lossy; sparse content honestly abstains as not-measured; the Flow-native-vs-EasyEffects founder A/B is still gated on the Toshiba at Step F). Auto EQ landed on this branch 2026-12-21 (Step E-Auto, on the curve-source seam Step E built: the brain generates a per-track corrective curve from the track's measured spectrum + her taste anchor + a matched output-device compensation profile — unknown devices honestly get track+taste only and the status says which inputs were used; her manual curve wins the moment she sets one, sparse content abstains as not-measured; the Auto on/off founder A/B is still gated on the Toshiba at Step F). There is no native decode yet. Honesty rule: quality seals reflect what's actually playing, never what's selected.
- **Upstream catch-up** — merge sync draft `sync/nightly-2026-11-14` (168 upstream commits, 64 conflicts drafted; gates 1 vitest failure left: upstream's new `direction.test.ts`, 15-file RTL pass).
- **SponsorBlock: keep, default off** — branch `sponsorblock-default-off`, decided 2026-11-14; fold into the sync merge.

## Coming soon

- **Final all-changes installer** (Windows + Linux from CI) — after the engine attach + upstream catch-up land and all gates are green on `deviants-tuned`.
- **In-app updater** — Tauri built-in updater, auto-check ≤once/24h (already queued in Feature 13). Standard, free for everyone, never gated.

## Idea

- **Hosted accounts / sync** — server-side library + settings sync, no reimport/export. Needs server budget. Opt-in only; local/off-grid stays first-class and fully working, never gated, no subscription API cost.
- **Saved themes sync** — `.ddtheme` packs + color schemes sync via the hosted account. Same opt-in rule; local themes keep working with zero account needed.

## Shipped

- Upstream sync Nov 11, 2026 (398 commits, merged into `deviants-tuned`).
- K3 multi-artist stations — merged 2026-11-12.
- Fixes batch (20 items) — merged 2026-11-12.
- DDT icon — merged 2026-11-12.
