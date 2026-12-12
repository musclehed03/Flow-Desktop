import { useCallback, useState } from "react";
import { prefersReducedMotion } from "../../lib/brand/ddtMark";
import { SETTINGS } from "../../lib/settings/schema";
import { useBoolPref } from "../../lib/usePreference";
import { Logo } from "./Logo";

// Startup splash: plays the full DDT flicker intro and locks onto the Flow mark
// + DDT + "Dollhouse Deviants Tuned" wordmark for a hold beat before unmount.
// Under Safe Motion / prefers-reduced-motion it skips the flicker and shows the
// final lock statically for a brief hold.
export function SplashIntro() {
  const [safeMotion] = useBoolPref(SETTINGS.SAFE_MOTION_ENABLED);
  const reducedMotion = safeMotion || prefersReducedMotion();
  const [locked, setLocked] = useState(() => reducedMotion);
  const handleFinalLock = useCallback(() => setLocked(true), []);
  const showLock = locked || reducedMotion;

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-1 flex-col items-center justify-center gap-3 select-none"
    >
      <Logo size={96} intro onFinalLock={handleFinalLock} />
      <p
        data-splash-lock-label=""
        aria-hidden={!showLock}
        className={`text-sm font-semibold tracking-wider text-on-surface ${
          reducedMotion ? "" : "transition-opacity duration-150"
        } ${showLock ? "opacity-100" : "opacity-0"}`}
      >
        Dollhouse Deviants Tuned
      </p>
    </div>
  );
}
