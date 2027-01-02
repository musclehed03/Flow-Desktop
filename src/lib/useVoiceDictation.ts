import { useCallback, useEffect, useRef } from "react";
import { SETTINGS } from "./settings/schema";
import { useBoolPref, usePreference } from "./usePreference";
import { getString } from "./i18n/index";
import {
  voiceBegin,
  voiceCancel,
  voiceErrorText,
  voiceFinish,
  voiceModelDownload,
  voiceModelInfo,
} from "./voice";
import {
  ensureVoiceSubscriptions,
  refreshVoiceAvailability,
  refreshVoiceModelStatus,
  useVoiceStore,
} from "../store/useVoiceStore";
import { useUiStore } from "../store/useUiStore";
import { useMusicPlayerStore } from "../store/useMusicPlayerStore";
import { usePlayerStore } from "../store/usePlayerStore";
import { useRunSearch } from "./useRunSearch";
import { FOCUS_SEARCH_EVENT } from "./windowEvents";

/** A press shorter than this latches listening on (toggle); a longer press is hold-to-talk. */
const LATCH_AFTER_MS = 300;

/**
 * The push-to-talk dictation flow behind the Voice button: press (or click)
 * to listen, release (or click again) to stop, and what was heard is typed
 * into the search box and searched — always shown to the user first as a
 * toast quoting the transcript. Nothing heard is a said-so toast, never
 * silence and never a guess.
 */
export function useVoiceDictation() {
  const [model] = usePreference(SETTINGS.VOICE_MODEL);
  const [pausePlayback] = useBoolPref(SETTINGS.VOICE_PAUSE_PLAYBACK);
  const phase = useVoiceStore((state) => state.phase);
  const status = useVoiceStore((state) => state.statusByModel[model]);
  const progress = useVoiceStore((state) => state.progressByModel[model]);
  const runSearch = useRunSearch();

  const pressStartedAt = useRef(0);
  const latched = useRef(false);
  const stopOnRelease = useRef(false);
  const pointerHandled = useRef(false);
  const ducked = useRef<{ music: boolean; video: boolean }>({ music: false, video: false });

  useEffect(() => {
    ensureVoiceSubscriptions();
    void refreshVoiceAvailability();
    void refreshVoiceModelStatus(model);
  }, [model]);

  const duckPlayback = useCallback(() => {
    if (!pausePlayback) return;
    const music = useMusicPlayerStore.getState();
    const video = usePlayerStore.getState();
    ducked.current = { music: music.isPlaying, video: video.isPlaying };
    if (music.isPlaying) music.pause();
    if (video.isPlaying) video.setIsPlaying(false);
  }, [pausePlayback]);

  const unduckPlayback = useCallback(() => {
    const was = ducked.current;
    ducked.current = { music: false, video: false };
    if (was.music) useMusicPlayerStore.getState().play();
    if (was.video) usePlayerStore.getState().setIsPlaying(true);
  }, []);

  const startDownload = useCallback(async () => {
    try {
      await voiceModelDownload(model);
    } catch {
      useUiStore.getState().showToast({
        message: getString("voice_download_failed"),
        variant: "error",
        durationMs: 8000,
      });
    }
    void refreshVoiceModelStatus(model);
  }, [model]);

  const start = useCallback(async () => {
    const store = useVoiceStore.getState();
    if (store.phase !== "idle") return;
    const current = store.statusByModel[model];
    if (current?.state === "downloading") {
      // A download is already running; the button shows its progress and
      // the press there is its cancel, handled by the button itself.
      return;
    }
    if (!current || current.state !== "ready") {
      // Never a dead button, never a silent fetch: the press explains the
      // one-time download and offers it as the toast's action.
      const info = voiceModelInfo(model);
      useUiStore.getState().showToast({
        message: getString("voice_model_needed", getString(model === "base.en-q5_1" ? "voice_model_base" : "voice_model_tiny"), info.sizeLabel),
        variant: "info",
        durationMs: 12000,
        actions: [
          { label: getString("voice_download_action"), onSelect: () => void startDownload() },
        ],
      });
      void refreshVoiceModelStatus(model);
      return;
    }
    duckPlayback();
    try {
      await voiceBegin(model);
      useVoiceStore.getState().setPhase("listening");
    } catch (error) {
      unduckPlayback();
      useUiStore.getState().showToast({
        message: getString("voice_error", voiceErrorText(error)),
        variant: "error",
        durationMs: 8000,
      });
    }
  }, [model, duckPlayback, unduckPlayback, startDownload]);

  const stop = useCallback(async () => {
    const store = useVoiceStore.getState();
    if (store.phase !== "listening") return;
    store.setPhase("working");
    try {
      const { text } = await voiceFinish(model);
      const transcript = text.trim();
      if (transcript) {
        // The transcript is always visible: quoted in the toast, and typed
        // into the search box by the search run itself.
        useUiStore.getState().showToast({
          message: getString("voice_heard", transcript),
          variant: "success",
          durationMs: 5000,
        });
        runSearch(transcript);
        window.dispatchEvent(new Event(FOCUS_SEARCH_EVENT));
      } else {
        useUiStore.getState().showToast({
          message: getString("voice_nothing_heard"),
          variant: "info",
          durationMs: 7000,
        });
      }
    } catch (error) {
      useUiStore.getState().showToast({
        message: getString("voice_error", voiceErrorText(error)),
        variant: "error",
        durationMs: 8000,
      });
    } finally {
      unduckPlayback();
      useVoiceStore.getState().setPhase("idle");
    }
  }, [model, runSearch, unduckPlayback]);

  const cancel = useCallback(() => {
    if (useVoiceStore.getState().phase !== "listening") return;
    void voiceCancel().catch(() => undefined);
    unduckPlayback();
    useVoiceStore.getState().setPhase("idle");
  }, [unduckPlayback]);

  // Escape cancels a listen in progress — a way out that is not a guess.
  useEffect(() => {
    if (phase !== "listening") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") cancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, cancel]);

  const onPointerDown = useCallback(() => {
    pointerHandled.current = true;
    pressStartedAt.current = Date.now();
    // A press on a latched (toggled-on) listen is the stop press, however
    // quick it is; a press that starts a listen decides latch-vs-hold on
    // release.
    stopOnRelease.current = phase === "listening" && latched.current;
    if (phase === "idle") {
      // The press latches from the start, not from the release: beginning a
      // listen is async (the mic opens, the model loads), and a quick tap's
      // release can be handled before the phase flips to "listening" — a
      // latch decided at release time was lost in that gap, and the next
      // tap then latched again instead of stopping (seen on device,
      // 2027-01-02). A genuine hold is still told apart at release by its
      // duration once the phase has caught up.
      latched.current = true;
      void start();
    }
  }, [phase, start]);

  const onPointerUp = useCallback(() => {
    if (phase !== "listening") return;
    if (stopOnRelease.current) {
      stopOnRelease.current = false;
      latched.current = false;
      void stop();
      return;
    }
    const heldMs = Date.now() - pressStartedAt.current;
    if (heldMs < LATCH_AFTER_MS) {
      // A quick tap latches: listening continues until the next press.
      latched.current = true;
      return;
    }
    void stop();
  }, [phase, stop]);

  const onClick = useCallback(() => {
    // Pointer presses are handled by pointerdown/up; a bare click is the
    // keyboard / assistive-tech path and toggles.
    if (pointerHandled.current) {
      pointerHandled.current = false;
      return;
    }
    if (phase === "listening") void stop();
    else if (phase === "idle") void start();
  }, [phase, start, stop]);

  return {
    phase,
    status,
    progress,
    handlers: { onPointerDown, onPointerUp, onClick },
  };
}
