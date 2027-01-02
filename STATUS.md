# Project status — Dollhouse Deviants Tuned

*Kept current by Sonja-On-Fire. Last updated Jan 2, 2027.*

## Current public build
v0.1.0-beta7.21

## Known issues in the current build
- Video casting can show the wrong length, cut off early, or stall. Cause found; the fix is built and in testing. Audio casting and local playback are not affected.
- Video playback is heavier than it should be on low-end hardware (2-core / 8 GB machines). Bounded in the upcoming build; being verified on real hardware now.
- No Linux .deb in the current release — the .deb build itself is being fixed. The AppImage is the Linux build meanwhile.

## In the works — next build, in testing now
### Added
- True cross-dissolve between videos (local playback)
- Sub-menu scrollbar sizing — every pane gets the Deviant Pink treatment, sized separately from the main bar
- A like follows the song — like the audio track or its official video and the song is liked on both; unlike from either side unlikes the song
- Slid stage layout — in video mode the album cover can sit beside the video instead of being replaced by it
- Saved searches — pin a whole search, words and filters together, and run it again any time from the Search page. Saved searches never expire and never get pushed out by the history limit, saving works even when history is paused, and each profile keeps its own list
- Folders — make your own folders in the sidebar, name them whatever you want, and file videos into them from a video's menu, the watch page, search results, or a multi-select. A folder is a filing cabinet, not a playlist — and deleting a folder never deletes the videos in it
- Tabs are on by default — no settings switch to hunt down first. A profile that deliberately turned tabs off keeps them off
- Tab groups — the groups formerly called Stacks get their plain name everywhere in the app. Groups keep their names, colors, and collapsed state, same as before
- Tab controls stay reachable when the sidebar is collapsed — new tab and search tabs live in the thin rail as icons with tooltips instead of vanishing
- Channel cards get their right-click menu — open in new tab included, same as video, playlist, and short cards already had
- Voice dictation — a Voice button in the top bar, right after the back and forward buttons. Hold it (or tap to latch) and talk; what you said fills the search box and runs the search. It listens and understands on your own machine with a small Whisper model that downloads once — nothing you say ever leaves the computer. Turn it off any time in Settings → Appearance, and pick the bigger, slower model there too if your machine can carry it

### Fixed
- Casting starts with the video's true duration — no more truncated casts
- Cast sessions keep playing past the end of a queue (the DJ continuation works on cast)
- Song/video switching while casting no longer restarts the track or drops video mode
- Fullscreen controls, cursor, and the station pill hide when idle; fullscreen survives track changes
- Fullscreen video controls stay on top of the picture and clickable — the expand control no longer sits under the video
- Profile photos can be framed — fit, zoom, reposition — instead of being center-cropped
- Settings side menu and other sub-panes get usable scrollbars
- Settings opens at the top — switching categories no longer lands you halfway down the page (same for changing filters in Likes, Playlists, Downloads, Subscriptions, and History)
- The main sidebar and every remaining sub-pane get their full-size scrollbar back — a styling conflict had quietly shrunk them to thin bars that were hard to grab
- The mini player's grab handle is the one at the top left — and it's the only one. The drag button that sat in the right-hand cluster and the decorative grip that never did anything are gone
- The achromatopsia palette keeps your dark or light theme instead of flipping you to light — the charcoal dark set is reachable again, and picking a palette never rewrites your saved theme setting
- First paint after a restart matches your palette and theme — no flash of the wrong colors while the app opens
- The station builder keeps your picks where you put them — a picked artist stays in the list marked Added, your search stays put instead of wiping, and saving a long playlist in shows Saving right away; it can't be double-clicked or closed out from under you mid-save
- Big playlists no longer re-draw every row on each keystroke in the filter — on a 2-core test machine, typing in a 414-video playlist filter went from about 3.6 CPU-seconds with a 2.6-second settle to 0.45 CPU-seconds and a 0.4-second settle
- Voice dictation crashed the app on older machines the first time it understood speech — the speech engine is now built for the machines Flow runs on, not the newer machines that built it
- A quick tap on the Voice button could take an extra tap to stop listening — one tap starts, the next tap stops, every time

## Standing design decisions
- **One player for everything** — music, music videos, and regular video run through a single player. It slims the app down, draws less on your machine, and there's never a question of which player is playing.
- Videos open in the inset player on the album-art screen with full controls underneath — fullscreen and pop-out are yours to choose
- SponsorBlock is OFF by default
- Stable volume is OFF on the Direct and native (Designer Core-Engine™) paths — no normalization there

## Coming soon
- **Designer Core-Engine™** — a native audio engine for Flow: verified EQ, Auto EQ that listens and suggests, beat- and key-aware crossfades, and an honest quality seal that measures your files instead of trusting their labels. In final testing now.
- **Flow DD Tuned for Android** — the full DD Tuned experience on your phone. In development.

## Report a problem
Issues are open on this repo — if something's broken, file it here and it lands on the work list.
