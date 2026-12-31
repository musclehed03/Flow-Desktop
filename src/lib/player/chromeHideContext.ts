import { createContext, useContext } from "react";

/**
 * The one idle-hide system for the fullscreen music player (Defects F+G):
 * FullLayer owns the timer and the hidden state; the surfaces inside it
 * (Now Playing controls region, the official-video stage's buttons)
 * consume this context so the cursor, the top bar, the bottom controls
 * and the stage buttons all hide and return together. Outside a provider
 * (standalone component tests) it is a permanent "shown" no-op.
 */
export interface ChromeHideState {
  hidden: boolean;
  reveal: () => void;
  setControlsHover: (hovering: boolean) => void;
}

const noop = () => {};

export const ChromeHideContext = createContext<ChromeHideState>({
  hidden: false,
  reveal: noop,
  setControlsHover: noop,
});

export function useChromeHide(): ChromeHideState {
  return useContext(ChromeHideContext);
}
