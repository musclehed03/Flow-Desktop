# Visualizer Research — Best-of-All-Worlds Catalog for Le' DeviantScope

Researched 2026-12-17 for Sonja Kelley / Dollhouse Deviants.
Purpose: catalog the visualizer TYPES and techniques in four reference sources — Cavasik, the
visualizer inside Flow (her desktop fork), EasyEffects, and Poweramp Equalizer's paid
visualization library — so the best ideas can be folded into Le' DeviantScope as a post-v1
expansion roadmap.

**DeviantScope's current state (baseline):** 4 visualizer types — Waveform, Spectrum bars,
Radial, Particles — × 8 color scenes, Canvas 2D rendering from a Web Audio `AnalyserNode`,
full-screen backdrop, persisted settings, Sensory Suite with typed colorblind palettes.

**License ground rule used throughout:** borrowing *ideas, layouts, and techniques* is fine.
Copying *code or preset files* requires license care — each source below flags its terms.

---

## 1. Cavasik (Linux) — the name is real, and so is Cavalier

**Name check:** "Cavasik" is a real, distinct app — not a typo for Cavalier. Both exist, both
are GTK4 front-ends for the **CAVA** spectrum engine, and they share DNA (Cavalier's original
author fsobolev also created the drawing-mode set Cavasik uses). Sonja's name was right.

### Cavasik — github.com/TheWisker/Cavasik, Flathub `io.github.TheWisker.Cavasik`

- **Stack:** Python + GTK4/libadwaita, Cairo drawing, shells out to CAVA for FFT data.
- **License: GPL-3.0-or-later.** Ideas free to borrow; code is copyleft — do not lift code
  into DeviantScope unless DeviantScope ships GPL-compatible.
- **Type inventory — combinatorial, not a preset list.** Five base drawing modes:
  1. **Bars** — classic spectrum columns
  2. **Waves** — filled/outline waveform-area curves driven by the spectrum
  3. **Levels** — segmented LED-style level blocks (stacked segments with gaps)
  4. **Particles** — dots that rise/float with band energy
  5. **Spine** — a central spine line with symmetric protrusions (ribcage/centipede look)
- **Multipliers on every mode:**
  - **Circle shape** — any mode wrapped into a radial/circular layout (2 circle modes)
  - **Five mirror modes** — Normal, Inverted (Reverse), Overlapping, Overlapping+Normal,
    Overlapping+Reverse; mirrored copy can take its own foreground colors
  - **Four drawing directions** — bottom→top, top→bottom, left→right, right→left
  - **Fill on/off** (outline-only rendering)
  - 1–10 stop linear gradients for foreground AND background, plus a looping **color
    animation** that gradually cycles the colors
  - CAVA tuning exposed: smoothing, noise reduction, bar count
- **What feels great:** the *combinatorics*. 5 modes × mirrors × directions × circle ×
  gradients feels like hundreds of looks from a tiny codebase. The separate color for the
  mirrored half is a small touch that reads as deliberate design. Colors can also be driven
  externally (pywal/DBus), so the visualizer matches the user's whole desktop.

### Cavalier — github.com/NickvisionApps/Cavalier, Flathub `org.nickvision.cavalier`

- **Stack:** C# + GTK4/libadwaita (rewritten from the original Python version), CAVA backend.
- **License: MIT** — the most permissive of the Linux pair; even code-level study is low-risk,
  though DeviantScope renders in TS/Canvas so it's technique reference, not a port source.
- **Type inventory — 11 drawing modes:** six "box" modes — **Wave, Levels, Particles, Bars,
  Spine, Splitter** (Splitter = split-channel/stereo-separated layout) — plus **Circle
  variants of every mode except Splitter** (Wave Circle, Levels Circle, Particles Circle,
  Bars Circle, Spine Circle).
- **Controls:** drawing direction (4-way), mirror, roundness of items, offset/margin,
  filled-or-outlined, single color / unlimited-stop gradient / **image** for foreground and
  background, borderless window, named profiles.
- **What feels great:** the Circle-variant trick doubles the catalog for near-zero extra code
  — same renderer, polar coordinate wrap. Roundness + filled/outlined toggles give one mode
  several personalities (hi-fi LED stack vs. soft blobs vs. wireframe).

---

## 2. The visualizer inside Flow (her fork, `~/Flow-Desktop` on the Pro 7)

Read directly from source: `src/lib/audio/visualizer.ts`,
`src/components/visualizer/VisualizerCanvas.tsx`, `src/lib/audio/milkdrop.ts`,
`src/lib/audio/visualizerPresetFile.ts`. **This is the richest of the four sources, and it's
already hers.**

### Architecture

- Canvas 2D render loop fed by a Web Audio `AnalyserNode` (1024-bin frequency + 2048-point
  waveform buffers), with per-bar peak tracking (`peaks[]` with configurable falloff),
  bass-energy extraction (mean of lowest 12 bins) driving a **beat pulse** parameter.
- **Adaptive quality:** FPS cap (15/30/60), silence detection throttles the loop to a slow
  poll when quiet, and `degradeVisualizer` steps quality down under load. Live config is read
  from a ref each frame — sliders apply instantly without restarting the loop.
- Surfaces: docked strip / inline / mini / fullscreen.

### Type inventory — 5 families × transforms

| Family | Technique |
|---|---|
| **spectrum** | Bars with peak-hold decay; log-ish bin mapping (`pow(t, 1.8)` over 75% of bins); gradient paint |
| **waveform** | Time-domain line, density-scaled point count, sensitivity-scaled amplitude |
| **radial** | Spokes from a center circle whose radius breathes with bass × beat amount |
| **nebula** | Golden-angle (2.39996 rad) particle spiral — phyllotaxis dots, radius/size/alpha driven by band level + bass |
| **feedback** | **MilkDrop via butterchurn (WebGL)** — full feedback/zoom/rotate preset engine (see below) |

- **Mirror transforms applied to any family:** none / horizontal / vertical / quad /
  **kaleidoscope** (rendered by drawing the layer once, then compositing mirrored copies).
- **Direction:** up / down / left / right.
- **Color system:** per-family color model — foreground, background, multi-stop gradient at
  an angle, and **color cycling**: `hue` mode rotates all stop hues over N seconds;
  `sequence` mode rotates the stop colors among positions. Per-family color overrides.
- **12 built-in presets** in three mood categories — **calm** (Noir, Quiet, Horizon,
  Moonwave), **energetic** (Orbit, Ladder, Cyan Split, Deviant Rush), **experimental**
  (Nebula Bloom, Quad Reactor, Milkdrop Voltage, Prism Step) — each tagged with a
  **flashRisk** flag; flash-risk presets and the MilkDrop family sit behind a strobe warning
  + Reduced Flash enforcement (`enforceReducedFlash` rewrites the config to safe values).
- **User presets:** save your own (up to 100), and **`.ddviz` export/import** — a JSON
  package format (`dollhouse-deviants-visualizer` v1) so preset packs can be shared as files.

### The MilkDrop layer (the big one)

- `feedback` family dynamically imports **butterchurn 2.6.7** (WebGL MilkDrop renderer,
  **MIT**) + **butterchurn-presets 2.4.7** (the standard preset bundle, package-licensed MIT;
  individual presets are community authors' works — see licensing note).
- Presets are grouped in the UI **by author** (parsed from the "Author - Title" name
  convention) — hundreds of looks in one dropdown.
- Flow's own touch: `customizeMilkdropPreset` **preserves the preset's original equations and
  author metadata** but overrides decay (from the falloff slider) and the waveform color
  (from the user's chosen color) — brand-tinting someone else's preset without forking it.

### License — read carefully

- Flow itself is **GPL-3.0-only** (upstream Flow-Tube). Flow's *visualizer code* therefore
  can't be copied into a non-GPL DeviantScope build. **But** the visualizer's design —
  families × mirror × direction × cycling colors × mood-categorized presets × .ddviz packs —
  is a set of ideas, and Sonja directed this design work in her own fork. Reimplementing the
  same architecture cleanly in DeviantScope's codebase is the safe path (and mostly done —
  DeviantScope already has types × scenes; it's missing the transform and color-cycle axes).
- **butterchurn is MIT** — the renderer library itself is clean to adopt. The preset bundle
  needs the care in §5.

---

## 3. EasyEffects — the measurement end of the spectrum

- **Stack:** PipeWire effects host (GPL-3.0); the spectrum is a *plugin in the effects
  chain*, so it can show the signal at its position in the chain (input side, output side,
  pre/post other effects). Rebuilt in 8.0 on Qt/QML/Kirigami with the spectrum drawn by
  **Qt Graphs**; 8.1 added custom spectrum colors and an **FPS cap** for spectrum + meters.
- **What it shows:** one thing, done precisely — a real FFT spectrum analyzer (log frequency
  axis, ~20 Hz–20 kHz) plus level meters (peak / true-peak in the Level Meter plugin).
  No entertainment modes, no presets-as-art. Older 7.x line (what's on Sonja's machines)
  renders the same analyzer in GTK with line/bars-style drawing and per-plugin options.
- **Borrowable techniques (ideas, all safe):**
  - **Latency compensation for the visualization** — EasyEffects can delay the spectrum
    drawing to match pipeline latency so what you *see* aligns with what you *hear*
    (directly relevant to DeviantScope's beat-offset/latency calibration story).
  - **FPS cap as a first-class setting** for the visualizer (battery/thermal honesty).
  - **Peak / true-peak level meters** alongside the pretty picture — a small "pro" readout.
  - Chain-position thinking: a "what the EQ is doing" view is a *utility* visualizer type,
    different in kind from the entertainment types.
- **What feels great:** nothing about it is a light show — and that's the lesson. It feels
  *trustworthy*. DeviantScope's education angle (Lumi-Guide: what you see / what it's doing /
  why it works) pairs naturally with one honest analyzer mode among the eye candy.

---

## 4. Poweramp Equalizer (paid) — the 300-preset library feel

### How it actually works

- Poweramp (player and the standalone Equalizer) renders **MilkDrop presets**: `.milk` files
  in the **MilkDrop 1 and 2 formats, including pixel-shader presets**. Internally it parses
  the preset, translates the EEL per-frame/per-pixel equations to Lua (LuaJIT VM) and the
  HLSL shaders to OpenGL ES GLSL.
- It adds one proprietary extension to the format: **spectrum bars defined inside a .milk
  preset**, so a preset can combine feedback art with a classic bar readout.
- **Library size:** the built-in + bundled preset count is in the **hundreds** (Sonja's
  "~300" is the right order of magnitude), and it grows by an open ecosystem:
  - Users can drop their own `.milk` files into a presets folder.
  - **Third-party preset packs ship as separate APKs** that Poweramp discovers at runtime
    (official example project: `maxmpz/powerampapi`, `poweramp_vis_presets_example`).
  - A whole Play Store cottage industry sells themed packs — e.g. CuatroLeches' "PowerMilk"
    lines: **SPECTRM (50+ presets), CLOUD (17), MODERN (11), ICE (11), NATURE, CLUB, EXTRA
    2/3…** — organized and sold *by mood/theme category*, plus a "Poweramp Spectrum Kit"
    editor app for making your own.

### Preset families inside the MilkDrop corpus

The hundreds of presets collapse into a handful of recurring visual families:

1. **Feedback tunnels & warps** — the frame is zoomed/rotated/warped each pass through a
   per-pixel mesh, producing infinite tunnels, melting, and kaleidoscopic drift. The
   signature MilkDrop look.
2. **Geometric / kaleidoscope** — symmetric mandalas, rotating polygons, mirrored grids.
3. **Fractal-ish & shader scenes** (MilkDrop 2) — custom shapes + shaders: nebulas, plasma,
   water/ripple simulations, raymarched-looking blobs.
4. **Waveform-centric** — one or more scope traces (incl. mirrored/starburst waveforms)
   riding over feedback backgrounds.
5. **Particle / starfield** — custom sprites and shapes emitted on beats, trails via decay.
6. **Spectrum hybrids** — bars/levels layered into the feedback scene (Poweramp's extension
   makes this a first-class family there).

### What makes the library feel rich (the transferable part)

- **Volume with near-zero marginal cost:** each preset is a small data file (equations +
  a few parameters), not new code. One engine, hundreds of looks.
- **Organization by name + author + theme packs**, not by technique — users browse vibes,
  not math. Favorites + cycling/random rotation keep it fresh hands-free.
- **An ecosystem, not a feature:** because presets are files, other people make and sell
  content for your app. The Spectrum Kit editor turns power users into suppliers.
- **Trails/decay as the house style:** MilkDrop's frame-feedback decay is why it feels
  "alive" next to a clean vector visualizer — the previous frame is always still dying
  beautifully underneath the current one.

### Licensing — the sharp edge

- MilkDrop presets are **individual authors' creative works**. The classic preset corpus
  circulates freely in open-source players (projectM, butterchurn) with author attribution
  preserved in the preset metadata, but there is **no blanket commercial license** over the
  whole corpus. Shipping hundreds of third-party `.milk` files inside a *commercial* app is
  the risky version of this idea.
- **Safe versions:** (a) adopt the MIT-licensed butterchurn *engine* and ship a small set of
  presets you wrote or have clear rights to; (b) let users import their own `.milk` files
  (their files, their responsibility — the Poweramp model); (c) keep author metadata intact
  wherever presets are used, as Flow does.
- Poweramp itself is proprietary/paid — ideas and format compatibility are fine; none of its
  code or bundled preset selection is borrowable material.

---

## 5. Synthesis — "Best of All Worlds" expansion list for DeviantScope

Ranked by **impact vs. effort** against DeviantScope's current Canvas 2D engine
(4 types × 8 scenes). Post-v1 roadmap; nothing here blocks the Dec 31 ship.

### Tier 1 — cheap multipliers (days, not weeks)

1. **Mirror transform axis** *(from Cavasik + Flow)* — none / horizontal / vertical / quad /
   kaleidoscope applied to any type, exactly Flow's `drawMirroredImage` compositing idea.
   One axis multiplies 4 types × 8 scenes into ~5× the looks. **Highest impact/effort on
   this list.**
2. **Color cycling** *(from Flow + Cavasik)* — hue-rotate cycle and sequence cycle over the
   scene's gradient stops, with cycle-period control, hard-disabled by Reduced Flash. Both
   reference apps independently converged on this; it's the "it feels alive while I do
   nothing" feature.
3. **Circle variants of existing types** *(from Cavalier)* — polar wrap for Spectrum
   (→ radial bars ring), Waveform (→ circular scope), Particles (→ orbit field). Cavalier
   proved the same renderer + polar transform doubles a catalog. (DeviantScope's Radial is
   already one of these; the win is generalizing the wrap.)
4. **Levels type** *(from Cavasik/Cavalier)* — segmented LED-block rendering of the spectrum
   (blocks with gaps, peak segment hold). Trivially different draw call over the same FFT
   data; reads completely differently from smooth bars, and it's the most
   achromatopsia-friendly type in the catalog (position + count, not hue).
5. **Direction axis** *(from Cavasik + Flow)* — up/down/left/right for Spectrum, Levels,
   Waveform. Nearly free; matters for TV/mirroring use (landscape) and portrait phones.

### Tier 2 — the feel upgrades (the Poweramp lesson)

6. **Feedback trails engine (Canvas 2D approximation)** — instead of clearing the frame,
   draw the previous frame back with slight scale/rotate/alpha decay before drawing the new
   layer. This single technique is 70% of the MilkDrop "alive" feel and needs no WebGL.
   Must respect Reduced Motion/Flash caps and the strobe-warning gate.
7. **Preset = type × scene × transform bundle, in mood categories** *(from Flow)* —
   restructure the library the Flow way: presets carry {type, scene, mirror, direction,
   cycling, density, falloff, beat}, browsed as **Calm / Energetic / Experimental** with
   flash-risk badges. Ship ~12 curated bundles at first — Flow's exact count is a good
   target. Finish the **`.ddviz` import/export** so packs are shareable files (Flow already
   proves the format; DeviantScope's spec predates it — reconcile the two).
8. **Beat-reactive layer** *(from Flow)* — bass-energy pulse parameter exposed to every
   type: radius breathing (radial), particle burst size (particles), glow/line-width pulse
   (waveform). DeviantScope already computes band data; this is wiring, not new math.

### Tier 3 — the big swings (weeks; pick one per release)

9. **butterchurn (MilkDrop/WebGL) as a fifth type** *(from Flow + Poweramp)* — the real
   300-preset world. MIT engine; ship only self-authored/cleared presets + **user .milk
   import** (Poweramp model) to stay license-clean. Highest ceiling, highest cost: WebGL
   surface in the Tauri WebView, preset picker UX, flash-risk gating per preset. This is
   the "huge upgrade" slot Lumi-Core-style — not a v1.x patch.
10. **Honest Analyzer mode** *(from EasyEffects)* — log-scale spectrum with frequency
    labels, peak-hold readout, and optional level meter; pairs with Lumi-Guide education
    copy ("what you see / what it's doing / why it works") and the latency-compensation
    story. Cheap to build, differentiates DeviantScope from every toy visualizer.
11. **Spine type** *(from Cavasik/Cavalier)* — central spine with symmetric band-driven
    protrusions. Niche but distinctive, and trivial once the mirror axis (pick 1) exists —
    it's a waveform variant with enforced horizontal symmetry.

### Explicitly not recommended

- **Copying Flow's visualizer code** into DeviantScope (GPL-3.0-only vs. a commercial
  listing) — reimplement the architecture instead; the design is already Sonja's.
- **Bundling the community .milk corpus** commercially — engine yes (MIT), corpus no
  (per-author works). User import + a small cleared house set is the clean route.
- **CAVA as an engine** — it's a desktop/system-audio FFT tool; DeviantScope's Web Audio
  analyser already does its job in-app. Borrow Cavasik's *mode design*, not its backend.

---

## Sources

- Cavasik: github.com/TheWisker/Cavasik (README, GPL-3.0), Flathub `io.github.TheWisker.Cavasik`
- Cavalier: github.com/NickvisionApps/Cavalier (MIT), Flathub `org.nickvision.cavalier`,
  release notes V2023.8.1-beta1 (Circle variants)
- Flow: local source read on Pro 7, `~/Flow-Desktop/src/lib/audio/{visualizer,milkdrop,
  visualizerPresetFile}.ts`, `src/components/visualizer/VisualizerCanvas.tsx`;
  butterchurn 2.6.7 / butterchurn-presets 2.4.7 (both MIT per package.json)
- EasyEffects: wwmm/easyeffects changelog (8.0 spectrum via Qt Graphs; 8.1 custom spectrum
  colors + FPS cap; 7.x latency compensation for the spectrum plugin), Wikipedia
- Poweramp: `maxmpz/powerampapi` — `poweramp_vis_presets_example` README (.milk format,
  EEL→Lua / HLSL→GLSL translation, preset APK mechanism, spectrum-bars extension);
  Play Store listings for Poweramp and third-party PowerMilk preset packs
