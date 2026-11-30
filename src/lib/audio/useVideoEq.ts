import { useEffect, useRef, type RefObject } from "react";

import { bindEqPersistence, useEqStore } from "../../store/useEqStore";
import { REFERENCE_SAMPLE_RATE } from "./eq/filterMath";
import { graphChangesSound, graphSpec } from "./eq/graphPlan";
import { changesSound } from "./eq/stateOps";
import { MediaEqEngine } from "./mediaEqEngine";

/**
 * Applies the shared equalizer, the volume boost and the lip-sync delay to one
 * video player. `audioKey` changes whenever the separate adaptive-playback
 * <audio> element mounts, unmounts or changes, so the engine follows it.
 * `delayMs` is the positive half of the audio delay: the video element's own
 * sound through the equalizer's delay node (the negative half, and the whole
 * delay for the separate audio element, is the clock offset in the player).
 */
export function useVideoEq(
  videoRef: RefObject<HTMLVideoElement | null>,
  audioRef: RefObject<HTMLAudioElement | null>,
  audioKey: string | null,
  boostGain: number,
  delayMs: number,
): void {
  const engineRef = useRef<MediaEqEngine | null>(null);

  useEffect(() => {
    // The pop-out window is its own JS context: it reads the equalizer from its settings.
    bindEqPersistence();
    const engine = new MediaEqEngine();
    engineRef.current = engine;
    const apply = () => {
      const { state, bypass, preview } = useEqStore.getState();
      const engaged =
        changesSound(state) ||
        (preview !== null && graphChangesSound(graphSpec(state, false, preview), REFERENCE_SAMPLE_RATE));
      engine.setEq(graphSpec(state, bypass, preview), engaged);
    };
    apply();
    const unsubscribe = useEqStore.subscribe((s, previous) => {
      if (s.state !== previous.state || s.bypass !== previous.bypass || s.preview !== previous.preview) apply();
    });
    return () => {
      unsubscribe();
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.setElements([videoRef.current, audioRef.current]);
  }, [videoRef, audioRef, audioKey]);

  useEffect(() => {
    engineRef.current?.setBoost(boostGain);
  }, [boostGain]);

  useEffect(() => {
    engineRef.current?.setDelay(delayMs);
  }, [delayMs]);
}
