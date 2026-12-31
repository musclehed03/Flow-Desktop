[![Title card](title-card.png)](https://github.com/musclehed03)

## Which one do I download?

Find the picture that matches your computer. You only need **one** file — that's it. Every button here is live: tap it and the file is yours.

<img src="docs/logos/windows.svg" width="20" alt="Windows logo"> **Windows** — most laptops & desktops

**[Download the Windows installer](https://github.com/musclehed03/Flow-Desktop/releases/download/v0.1.0-beta7.21/Flow_0.1.0-beta7.21_windows_x64-setup.exe)**

On a Snapdragon / ARM Windows laptop? [Get the ARM installer](https://github.com/musclehed03/Flow-Desktop/releases/download/v0.1.0-beta7.21/Flow_0.1.0-beta7.21_windows_arm64-setup.exe) instead. Don't want to install anything? [There's a portable .zip](https://github.com/musclehed03/Flow-Desktop/releases/download/v0.1.0-beta7.21/Flow_0.1.0-beta7.21_windows_x64-portable.zip).

<img src="docs/logos/linux.svg" width="20" alt="Linux logo"> **Linux** — don't know which file? Start here

**[Easiest: get the AppImage — it works on almost any Linux](https://github.com/musclehed03/Flow-Desktop/releases/download/v0.1.0-beta7.21/Flow_0.1.0-beta7.21_linux_amd64.AppImage)**

Nothing to install — make it executable and double-click it. Or find your picture below:

- <img src="docs/logos/ubuntu.svg" width="20" alt="Ubuntu logo"> **Ubuntu** 22.04 and up — [get the .deb →](https://github.com/musclehed03/Flow-Desktop/releases/download/v0.1.0-beta7.21/Flow_0.1.0-beta7.21_linux_amd64.deb)
- <img src="docs/logos/linuxmint.svg" width="20" alt="Linux Mint logo"> **Linux Mint** 21 and up — [get the .deb →](https://github.com/musclehed03/Flow-Desktop/releases/download/v0.1.0-beta7.21/Flow_0.1.0-beta7.21_linux_amd64.deb)
- <img src="docs/logos/debian.svg" width="20" alt="Debian logo"> **Debian** 12 and up — [get the .deb →](https://github.com/musclehed03/Flow-Desktop/releases/download/v0.1.0-beta7.21/Flow_0.1.0-beta7.21_linux_amd64.deb)
- <img src="docs/logos/fedora.svg" width="20" alt="Fedora logo"> **Fedora** — [get the .rpm →](https://github.com/musclehed03/Flow-Desktop/releases/download/v0.1.0-beta7.21/Flow_0.1.0-beta7.21_linux_x86_64.rpm)
- <img src="docs/logos/redhat.svg" width="20" alt="Red Hat logo"> **Red Hat** — [get the .rpm →](https://github.com/musclehed03/Flow-Desktop/releases/download/v0.1.0-beta7.21/Flow_0.1.0-beta7.21_linux_x86_64.rpm)
- <img src="docs/logos/opensuse.svg" width="20" alt="openSUSE logo"> **openSUSE** — [get the .rpm →](https://github.com/musclehed03/Flow-Desktop/releases/download/v0.1.0-beta7.21/Flow_0.1.0-beta7.21_linux_x86_64.rpm)
- <img src="docs/logos/raspberrypi.svg" width="20" alt="Raspberry Pi logo"> **Raspberry Pi** or any ARM computer — [get the ARM version →](https://github.com/musclehed03/Flow-Desktop/releases/download/v0.1.0-beta7.21/Flow_0.1.0-beta7.21_linux_aarch64.AppImage)

**Regular or ARM?** Almost every normal computer is the regular one. ARM is only for Raspberry Pi and a few special laptops — if nobody ever told you yours is ARM, it isn't.

**You can ignore** the **.sig** files and **latest.json** — those are for the app's built-in updater, not for you.

Something broken? [Issues are open](https://github.com/musclehed03/Flow-Desktop/issues) — tell me, and it lands on the work list.

[github.com/musclehed03](https://github.com/musclehed03) · [dollhousedeviants.com](https://dollhousedeviants.com)

<p align="center">
  <img src="docs/assets/dollhouse-deviants-logo.jpg" alt="Dollhouse Deviants" width="420">
</p>
<p align="center">
  <img src="docs/assets/sonja-doll.png" alt="Sonja Doll coding avatar" width="170">
</p>
<p align="center">Tuned by the Doll — Sonja Kelley, Dollhouse Deviants</p>
<p align="center"><strong>The screen stays lit. The library stays local.</strong></p>

<p align="center">
  Dollhouse Deviants Tuned is a watching-focused fork of <strong>Flow Desktop by Dev AE / A-EDev (Aedev), part of Flow-Tube</strong>.<br>
  The upstream project, original documentation, artwork, credits, and GPL terms remain below.
</p>
<p align="center">
  <img src="assets/deviants/tuned.svg" alt="Dollhouse Deviants Tuned">
  <img src="assets/deviants/video-first.svg" alt="Video first playback">
  <img src="assets/deviants/build-order.svg" alt="Build order: Windows then Linux">
</p>

## Project status

What's known, what's being worked on, and what's coming: [STATUS.md](STATUS.md)

## Dollhouse Deviants Tuned upgrades

Upstream: [Flow-Tube / Flow-Desktop](https://github.com/Flow-Tube/Flow-Desktop).

A local cut for long nights with music videos. The video Watch player and audio music player remain separate. Synced with upstream nightly; everything below is shipped on `deviants-tuned`.

- **Platform display names:** Windows uses **Flow-Tube: Dollhouse Deviants Tuned (Desktop)**; Linux uses **Flow-Tube: Dollhouse Deviants Tuned (Linux)**. Tauri forbids colons in `productName`, so package/installer names use **Flow-Tube - Dollhouse Deviants Tuned (Desktop)** / **(Linux)**; window titles and About retain the colon wording. Bundle identifier `io.github.aedev.flow.desktop` remains unchanged.
- **Music videos first:** enabled by default in Player settings. Video songs open Watch with the queue; ATV/audio starts retain the music player. Turn it off for upstream routing and candidate filtering.
- **Keep watching view:** enabled by default in Player settings. Queue advances retain the watching layout and recover automatic PiP; manual PiP remains under your control. The auto-PiP toggle also uses the schema's `true` default. The continue-watching prompt is dismissible.
- **Direct mode + Designer Core-Engine™:** the native engine (Deviant Multimedia Engine™ hands, Deviant NomosLock™ brain) attaches through the output-engine registry. On Windows it opens the device WASAPI-exclusive; in a build with no native backend it reports exactly that and never opens a shared stream. Direct mode bypasses the browser mixer; an honest source badge shows the real format (`Direct · Lossy · Opus · 160 kbps · 48 kHz`) instead of pretending lossy is lossless.
- **Audio delay (lip-sync):** a video audio-delay setting with an Audio-pane control, for when picture and sound drift apart.
- **EQ, 10-band + parametric:** 10-band graphic EQ plus parametric filters (up to 20), preamp, compressor, and limiter.
- **Last.fm scrobbling:** embedded scrobbler with your own API key; the upstream keychain scrobbler stays as fallback. A double-scrobble guard pauses the upstream reporter while the embedded one runs.
- **Library Doctor:** hunts exact and near-duplicate tracks and dead tracks in the library.
- **Local music stats:** on-device stats with skip rates and forgotten favorites.
- **Reduced flash:** reduced-flash enforcement, covered by tests.
- **Bulk TIDAL playlist import:** Import Data accepts multiple resolved `flow-playlist` version 1 JSON files or ZIP archives. All JSON entries are processed, track order is preserved, existing playlist names are skipped whole, and each file gets a result. The library is saved once per batch. CSV membership joins are not included.
- **Radio, Endless & Genius DJ:** artist and genre stations retain their identity; radio discovery offers less/moderate/more. Genius DJ defaults on, avoids automatic repeats in both players, and refills exhausted queues. Explicit replay and repeat modes stay available.
- **Dollhouse Deviants Sensory Suite:** Focus Mode, Safe Motion (OS default on first run), Readable Font, High Contrast, typed Color Blind Support (deuteranomaly, protanomaly, deuteranopia, protanopia, tritanomaly, tritanopia, achromatopsia), Light Theme, and Simplified View persist locally. Fast custom tooltips (~500 ms) on every user-definable thing, with a global off switch. Open Deviant Controls anywhere or use Appearance settings. Safe Motion pauses new videos for a photosensitivity notice; it cannot remove flashes from footage. Both players support transport shortcuts; the audio mini-player remains the dock, separate from video PiP. Adapted from [Dollhouse Deviants' Sensory Suite](https://github.com/Dollhouse-Deviants-Co/remix-4.0-Dollhouse-Deviants).
- **Radio extras:** name and resume artist/genre stations from Music Home; refill from owned playlists and downloads; see source-backed track reasons; keep one DJ played set across both players. Exactly three Daily Mix station slots use current listening and co-listen clusters; empty slots explain that more listening is needed.
- **Privacy sync design:** [SYNC_DESIGN.md](SYNC_DESIGN.md) audits the existing engine and recommends owner-controlled encrypted sync bundles. Design only: no new transport, server, account or cloud integration.
- **Related Songs:** open a library-filtered snapshot from either player. The list stays frozen across track changes; adding marks a row in place. Close and reopen for a fresh snapshot.
- **Audio visualizers:** real analyser-driven spectrum, waveform, radial, particles, and MIT Butterchurn/MilkDrop presets; named presets, palettes, inline/mini/fullscreen modes, capped FPS and automatic quality reduction. Safe Motion freezes visuals; Focus and Simplified View hide them. Animated visuals require sensory acknowledgement. See [additional third-party notices](THIRD_PARTY_NOTICES.md).
- **Visualizer preset studio:** 12 built-in presets with a preset studio and `.ddviz` preset files.
- **Theme studio:** build custom themes in a visual editor with per-region controls.
- **Smart playlists:** a smart-playlist editor with library metadata backfill, and multi-artist stations on the new stack.
- **Mixed-media playlist routing:** playlists that mix video and audio route each item to the right player.
- **Dockable panels, launch restore, drag-and-drop:** dockable live-preview panels, session restore on launch, and drag-and-drop into the player.
- **Musical crossfade:** off by default; choose 1–12 seconds and optionally fade explicit picks. Automatic and Next/Previous transitions use equal-power gains, per-track normalization, and an overlap-only peak limiter. Available tempo/phrase/key metadata guides alignment and clash avoidance; absent metadata uses the chosen duration. Seeks cancel overlap and suppress automatic fade triggers briefly. Watch video hand-offs remain separate.
- **SponsorBlock, off by default:** SponsorBlock ships default-off.
- **Updater, fork releases:** the updater endpoint points at fork releases with the fork signing key.
- **Dollhouse Deviants branding:** DDT pink/cyan icons (including the fixed 256/512 sizes), splash, and tuned badges.
- **Platform scope:** Apple targets and CI entries are removed; shared cross-platform source stays. RPM builds require the `rpm` / `rpmbuild` system tools. RPM packaging maps the prerelease separator to its native `~` representation.
- **Build priority:** Windows x64 NSIS first; Linux x64 Debian/RPM and AppImage second. Build artifacts only; no deployment, release, tag, or macOS work in this fork pass.

The following is the upstream README, preserved in full. Upstream download links refer to upstream builds.

---

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://assets.flow-tube.org/v1/banners/flow-desktop-dark.svg">
    <img alt="Flow Desktop. Privacy-first YouTube and YouTube Music for Windows and Linux." src="https://assets.flow-tube.org/v1/banners/flow-desktop-light.svg" width="100%">
  </picture>

  **A privacy-respecting YouTube and YouTube Music client with a native, fully local recommendation engine.**

  Flow Desktop is the desktop companion to [Flow for Android](https://github.com/Flow-Tube/Flow), built with Rust, Tauri, React, and TypeScript.

  <p>
  <a href="https://github.com/Flow-Tube/Flow-Desktop/releases/latest"><picture><source media="(prefers-color-scheme: dark)" srcset="https://assets.flow-tube.org/v1/badges/pill/get-windows-dark.svg"><img alt="Download for Windows" src="https://assets.flow-tube.org/v1/badges/pill/get-windows-light.svg" height="60"></picture></a>
  <a href="https://github.com/Flow-Tube/Flow-Desktop/releases/latest"><picture><source media="(prefers-color-scheme: dark)" srcset="https://assets.flow-tube.org/v1/badges/pill/get-linux-dark.svg"><img alt="Download for Linux" src="https://assets.flow-tube.org/v1/badges/pill/get-linux-light.svg" height="60"></picture></a>
  <a href="https://flatpark.org/apps/io.github.aedev.flow.desktop/"><img alt="Get it on FlatPark" src="https://flatpark.org/badges/get-it-on-flatpark.svg" height="60"></a>
  </p>
  <p>
  [Desktop: Windows · Linux](#downloads-and-supported-systems)
  <picture><source media="(prefers-color-scheme: dark)" srcset="https://assets.flow-tube.org/v1/badges/split/tauri-dark.svg"><img alt="Built with Rust · Tauri 2" src="https://assets.flow-tube.org/v1/badges/split/tauri-light.svg" height="32"></picture>
  <a href="LICENSE"><picture><source media="(prefers-color-scheme: dark)" srcset="https://assets.flow-tube.org/v1/badges/split/license-dark.svg"><img alt="License: GPL-3.0" src="https://assets.flow-tube.org/v1/badges/split/license-light.svg" height="32"></picture></a>
  </p>

  [**Downloads**](https://github.com/Flow-Tube/Flow-Desktop/releases) · [**Android app**](https://github.com/Flow-Tube/Flow) · [**Community**](https://www.reddit.com/r/Flow_Official/) · [**Support development**](#support--donations)
</div>

> Flow Desktop is under active development. Features and storage formats may change before the first stable release.

---

## Features

- Native video playback with quality and codec selection, SABR/DASH/HLS support, chapters, subtitles, playback speed, queues, mini-player, and Picture-in-Picture.
- YouTube Music home, search, artists, albums, playlists, queue management, synchronized lyrics, repeat, shuffle, and equalizer controls.
- A dedicated Shorts feed with comments, descriptions, saved Shorts, looping, auto-next, and timed scrolling modes.
- Local subscriptions, playlists, Watch Later, likes, albums, video and music history, Continue Watching, and regional Explore feeds.
- Channel pages with videos, Shorts, playlists, community posts, comments, and live chat support.
- SponsorBlock, DeArrow, Return YouTube Dislike, and Discord Rich Presence integrations.
- Imports from Flow backups, Google Takeout, NewPipe, LibreTube, FreeTube, and OPML.

### Movies & TV

An optional section, off until you turn it on in Settings, for browsing and tracking movies, shows, and anime with data from TMDB and AniList.

- **Browse:** a home carousel with trending, genre, world cinema, streaming service, studio, franchise, and anime rows; filterable See all lists; search across movies, shows, anime, and people.
- **Title pages:** cast, trailers that never touch your YouTube history, where to watch in your country, credits scene notes, an episode ratings grid, and a custom poster picker.
- **People, studios, and collections:** filmography timelines, studio and network pages, collections in release order, and AniList anime watch order, each counting how much you've finished.
- **Anime extras:** a seasonal chart and filler and recap badges with a Hide filler setting.
- **Tracking:** statuses, half-star ratings, notes, rewatches, episode ratings, bulk marking with Undo, custom and dynamic lists, Pick for me, and a dated diary.
- **What's next:** Continue watching, Up next, a month, week, and agenda calendar with .ics export, and new episode or release reminders.
- **Recap:** time watched, top genres, actors, directors, and studios, your busiest days, and your ratings next to TMDB's.
- **Import and export:** Letterboxd, IMDb, Trakt, Simkl, and MyAnimeList imports with Undo; exports as a Flow file, a Letterboxd CSV, or a spreadsheet.
- **Your choices:** spoiler blur, hiding watched titles or episodes, an adult titles switch, and a maximum age rating.
- **Sources:** Stremio add-on support, managed on the Extensions page.

Everything stays on your computer and goes into backups. None of it is synced, and nothing is tracked online.

### FlowNeuro

FlowNeuro is Flow's native local recommendation engine. It learns from watches, skips, likes, dislikes, searches, topic preferences, and creator affinity, and ranks content on your device without sending a recommendation profile to a Flow server.

The Control Center lets you inspect topic weights, time-based patterns, channel memory, learning activity, and blocked content. You can export, import, reset, or temporarily pause learning with Deep Flow mode.

---

## Privacy and security

- No Google account is required, and Flow contains no advertising or analytics SDK.
- History, settings, library data, and recommendation state are stored locally in SQLite.
- Tauri permissions are restricted to the main window and the OS, dialog, and external-link capabilities the app uses.
- A strict Content Security Policy blocks arbitrary scripts, frames, objects, and remote application code.
- Rust validates search terms, video IDs, channel IDs, browse IDs, and continuation tokens before network requests.
- Media is relayed through a tokenized loopback-only proxy instead of exposing a public local server.
- BotGuard and PO-token handling run through a native hidden WebView, with a packaged Node script retained only as a compatibility fallback.

Flow still contacts YouTube and optional services such as SponsorBlock, DeArrow, Return YouTube Dislike, and configured lyrics providers when their features are used.

---

## Downloads and supported systems

Apple builds are upstream-only — this fork ships Windows and Linux.

Release builds are published through [GitHub Releases](https://github.com/Flow-Tube/Flow-Desktop/releases).

- **Stable:** reviewed releases intended for normal use.
- **Beta / RC:** public GitHub prereleases for wider testing. These install as **Flow Beta** with isolated application data.
- **Nightly:** automatic snapshots from `main`. These install as **Flow Nightly**, use isolated data, and may be unstable. Download the latest packages from the [Nightly release](https://github.com/Flow-Tube/Flow-Desktop/releases/tag/nightly), which every new build replaces.

| Platform | Supported versions | Architectures | Packages |
| --- | --- | --- | --- |
| Windows | Windows 10 22H2, Windows 11 | x64, ARM64 | NSIS installer, portable zip |
| Linux | Ubuntu 22.04+, Debian 12+, and comparable modern distributions | x64, ARM64 | AppImage, `.deb`, `.rpm`, Flatpak ([FlatPark](https://flatpark.org/apps/io.github.aedev.flow.desktop/)) |

Linux builds require a compatible glibc, GTK 3, and WebKitGTK 4.1 environment. Legacy 32-bit systems are not supported. See [docs/LINUX.md](docs/LINUX.md) for which package to pick, graphics problems, codecs, sync and moving from Beta to Stable.

### Updating with dnf on Fedora

Flow Nightly has its own signed dnf repository, so `sudo dnf upgrade` updates it with the rest of your system:

```sh
sudo dnf config-manager addrepo --from-repofile=https://flow-tube.github.io/Flow-Desktop/rpm/flow-desktop-nightly.repo
sudo dnf install flow-desktop-nightly
```

Flow Beta gets its repository (`flow-desktop-beta.repo`) with the next beta. Once a repository is set up, Flow's own updater stays off. See [Updating with dnf](docs/LINUX.md#updating-with-dnf) for dnf 4 and rpm-ostree.

### Portable Windows copy

`Flow_<version>_windows_x64-portable.zip` (or `arm64`) runs Flow from any folder you can write to, such as a USB drive, without installing it. Unzip it and run `Flow.exe`. Everything Flow writes stays in that folder: `data\` for your library, history, settings and the web view's cache, and `Downloads\` for downloads. The empty `portable` file next to `Flow.exe` turns this on, so keep it.

- Keys for Sync and Last.fm stay in this computer's Credential Manager, named after the copy, so the folder carries none. On another computer, Sync asks you to link the device again.
- Settings > About > **Remove Flow's traces from this PC** deletes those keys and Flow's notification entry, then closes Flow. Use it before deleting the folder or leaving a shared computer.
- A portable copy doesn't update itself: unzip the new version over the folder and your data stays. It doesn't open `flow://` links or links from the browser extension; those go to the installed Flow, which can run at the same time.
- It needs the Microsoft Edge WebView2 Runtime, which Windows 10 and 11 usually have. The installer adds it when it's missing; the portable copy says so instead.

### Opening Flow on macOS

Flow isn't signed with an Apple Developer ID or notarized yet, so the first launch is blocked with a message such as "Apple could not verify Flow is free of malware" or "Flow is damaged and can't be opened". To open it:

1. Open the DMG and drag Flow into your Applications folder. Flow can only update itself from there.
2. In Terminal, remove the download mark macOS puts on the app:

   ```sh
   xattr -dr com.apple.quarantine /Applications/Flow.app
   ```

   For a Beta or Nightly build, use `"/Applications/Flow Beta.app"` or `"/Applications/Flow Nightly.app"`, with the quotes.
3. Open Flow as usual.

Without Terminal: try to open Flow once, then go to **System Settings > Privacy & Security**, scroll down to the message about Flow and click **Open Anyway**. Updates Flow installs itself don't need this again.

### Flatpak (FlatPark)

[FlatPark](https://flatpark.org/apps/io.github.aedev.flow.desktop/) offers Flow as a Flatpak. It downloads the official `.deb` from this repository's releases, unmodified, at install time, and runs it on the GNOME runtime with its codecs, so H.264, VP9 and AV1 all play. Updates come through Flatpak; Flow's own updater stays off there.

```sh
flatpak remote-add --if-not-exists flatpark https://dl.flatpark.org/flatpark.flatpakrepo
flatpak install flatpark io.github.aedev.flow.desktop
```

FlatPark follows the latest GitHub release, betas included, and not the nightly builds. The packaging lives in the [FlatPark registry](https://github.com/flatpark/flatpark/tree/main/registry/io.github.aedev.flow.desktop), where packaging issues go.

### Linux media codecs

On Linux, video decoding goes through WebKitGTK and the system GStreamer plugins (Windows ships its own decoders). If audio plays but video stays frozen on a spinner, a video decoder is missing.

- **AppImage** — bundles the required GStreamer codec plugins (including `gst-libav` for H.264); no system codec packages are needed.
- **`.deb`** — declares the codec plugins as dependencies. Install with `sudo apt install ./Flow_*.deb` so they are pulled in automatically.
- **`.rpm`** — the freely licensed plugins are hard dependencies. On Fedora, a full H.264 decoder is only available through [RPM Fusion](https://rpmfusion.org/Configuration) for patent reasons (Fedora's own OpenH264 can't decode most YouTube video): enable RPM Fusion and run `sudo dnf swap ffmpeg-free ffmpeg --allowerasing` and `sudo dnf install gstreamer1-plugin-libav`, or use the AppImage instead. Without it, Flow plays VP9, which Fedora always has.

### Linux startup crashes and blank windows

If the app opens to a blank or white window, that is usually the WebKitGTK DMABUF renderer failing on your graphics stack (common with NVIDIA proprietary drivers and some Wayland sessions). Flow disables it automatically and, if a launch still fails to render, **escalates GPU workarounds on the next launch on its own**: first forcing software compositing (`WEBKIT_DISABLE_COMPOSITING_MODE=1`), then falling back to X11/XWayland (`GDK_BACKEND=x11`). A clean launch resets this. You can still override any of these yourself — for example `WEBKIT_DISABLE_DMABUF_RENDERER=0` to re-enable the DMABUF renderer.

If the app aborts on startup with `Could not create default EGL display: EGL_BAD_PARAMETER` (seen on some Arch-family / Mesa systems with the **AppImage**), that is a known Tauri AppImage packaging issue: a bundled `libwayland` client library conflicts with your system's newer Mesa/EGL stack. As an interim workaround, delete the bundled Wayland libraries and run the extracted app:

```sh
./Flow_*_linux_amd64.AppImage --appimage-extract
rm squashfs-root/usr/lib/*wayland*so*
./squashfs-root/AppRun
```

The `.deb`, `.rpm` and the FlatPark Flatpak use the system's or the runtime's own libraries and avoid this class of issue; prefer those when the AppImage fails.

---

## Development

Requirements: Node.js 22.12+, pnpm 11.9+, stable Rust, and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your operating system.

```sh
pnpm install --frozen-lockfile
pnpm tauri dev
```

Build packages for the current operating system:

```sh
pnpm test
pnpm build
pnpm tauri build
```

Windows and Linux packages are built natively by the GitHub Actions release workflow. Production Windows releases should be signed before publication.

---

<a id="support--donations"></a>
## Support & donations

Flow is free and open-source software maintained by an independent developer. Patreon supports card, PayPal, Apple Pay, recurring support, and one-time tips.

<a href="https://opencollective.com/flow-tube"><picture><source media="(prefers-color-scheme: dark)" srcset="https://assets.flow-tube.org/v1/badges/pill/support-opencollective-dark.svg"><img alt="Support Flow on Open Collective" src="https://assets.flow-tube.org/v1/badges/pill/support-opencollective-light.svg" height="60"></picture></a>
<a href="https://patreon.com/A_EDev"><picture><source media="(prefers-color-scheme: dark)" srcset="https://assets.flow-tube.org/v1/badges/pill/support-patreon-tonal-dark.svg"><img alt="Support Flow on Patreon" src="https://assets.flow-tube.org/v1/badges/pill/support-patreon-tonal-light.svg" height="60"></picture></a>

You can also donate directly with crypto. Scan a QR code using a compatible wallet, or click it where custom wallet links are supported. The address and network are printed below every code — always verify both before sending.

<table>
  <tr>
    <td align="center">
      <strong>USDT · TRC20</strong><br><br>
      <a href="tron:TRz7VDrTWwCLCfQmYBEJakqcZgbFNWfUMP"><img src="Assets/donations/usdt-trc20.png" alt="USDT TRC20 donation QR code" width="170"></a><br><br>
      <code>TRz7VDrTWwCLCfQmYBEJakqcZgbFNWfUMP</code>
    </td>
    <td align="center">
      <strong>Bitcoin · BTC</strong><br><br>
      <a href="bitcoin:bc1qgmkkxxvzvsymtpfazqfl93jw6k4jgy0xmrtnv8?label=Flow%20Development"><img src="Assets/donations/bitcoin.png" alt="Bitcoin donation QR code" width="170"></a><br><br>
      <code>bc1qgmkkxxvzvsymtpfazqfl93jw6k4jgy0xmrtnv8</code>
    </td>
    <td align="center">
      <strong>Ethereum · ERC-20</strong><br><br>
      <a href="ethereum:0xfbac6f464fec7fe458e318971a42ba45b305b70e"><img src="Assets/donations/ethereum.png" alt="Ethereum donation QR code" width="170"></a><br><br>
      <code>0xfbac6f464fec7fe458e318971a42ba45b305b70e</code>
    </td>
  </tr>
  <tr>
    <td align="center" colspan="2">
      <strong>Solana · SOL</strong><br><br>
      <a href="solana:7b3SLgiVPb8qQUvERSPGRWoFoiGEDvkFuY98M1GEngug?label=Flow%20Development"><img src="Assets/donations/solana.png" alt="Solana donation QR code" width="170"></a><br><br>
      <code>7b3SLgiVPb8qQUvERSPGRWoFoiGEDvkFuY98M1GEngug</code>
    </td>
    <td align="center">
      <strong>Monero · XMR</strong><br><br>
      <a href="monero:8AgaxZnpEvT8VXJpczpL7BQejwSEw97saJmKYqq4zKErbe9bkYSwUhJ813msPPbdYhF11oz4N7tfEj4Zi6k27fKD83ca1if"><img src="Assets/donations/monero.png" alt="Monero donation QR code" width="170"></a><br><br>
      <code>8AgaxZnpEvT8VXJpczpL7BQejwSEw97saJmKYqq4zKErbe9bkYSwUhJ813msPPbdYhF11oz4N7tfEj4Zi6k27fKD83ca1if</code>
    </td>
  </tr>
</table>

Wallet URI support varies between wallet applications. Bitcoin, Ethereum, Solana, and Monero QR codes use their standard payment URI formats; the TRC20 code uses a Tron URI and may fall back to displaying the address in wallets that do not register the scheme.

---

## License

Flow Desktop is free software licensed under the [GNU General Public License v3.0](LICENSE).

This license requires that any project using Flow's source code, including the FlowNeuro engine, must also be released as open source under GPLv3. It may not be used in a proprietary or closed-source application.

Copyright © 2025–2026 A-EDev

---

## Star History

<a href="https://github.com/Flow-Tube/Flow-Desktop/stargazers">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://assets.flow-tube.org/v1/stars/stars-flow-desktop-dark.svg">
    <img alt="Star history of Flow Desktop" src="https://assets.flow-tube.org/v1/stars/stars-flow-desktop-light.svg" width="100%">
  </picture>
</a>

---

<div align="center">
  <a href="https://github.com/Flow-Tube"><picture><source media="(prefers-color-scheme: dark)" srcset="https://assets.flow-tube.org/v1/badges/pill/part-of-flow-dark.svg"><img alt="Part of the Flow ecosystem" src="https://assets.flow-tube.org/v1/badges/pill/part-of-flow-light.svg" height="60"></picture></a>
</div>
