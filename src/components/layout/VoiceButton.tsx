import { Loader2, Mic } from "lucide-react";
import { SETTINGS } from "../../lib/settings/schema";
import { useBoolPref } from "../../lib/usePreference";
import { getString } from "../../lib/i18n/index";
import { useVoiceDictation } from "../../lib/useVoiceDictation";
import { useVoiceStore } from "../../store/useVoiceStore";
import { voiceModelDownloadCancel } from "../../lib/voice";

/**
 * The Voice button: a labeled pill in the top bar's left cluster, right
 * after the back/forward pair — Sonja's placement. Push-to-talk dictation
 * into search. It renders nothing on builds that cannot listen and nothing
 * while the setting is off, so it is never a dead button; with no model on
 * the device yet, a press offers the one-time download instead of failing.
 * State is carried by the label, the pressed state, and the level meter —
 * never by color alone.
 */
export function VoiceButton() {
  const [enabled] = useBoolPref(SETTINGS.VOICE_ENABLED);
  const available = useVoiceStore((state) => state.available);
  const level = useVoiceStore((state) => state.level);
  const { phase, status, progress, handlers } = useVoiceDictation();

  if (!enabled || available !== true) return null;

  const percent = (received: number, total: number) =>
    total > 0 ? Math.floor((received / total) * 100) : 0;
  const downloading =
    progress?.state === "downloading"
      ? percent(progress.received, progress.total)
      : status?.state === "downloading"
        ? percent(status.received, status.total)
        : null;

  const label =
    phase === "listening"
      ? getString("voice_listening")
      : phase === "working"
        ? getString("voice_working")
        : downloading !== null
          ? getString("voice_downloading", downloading)
          : getString("voice_button");

  return (
    <button
      type="button"
      title={getString("voice_tooltip")}
      aria-label={label}
      aria-pressed={phase === "listening"}
      disabled={phase === "working"}
      {...handlers}
      onClick={(event) => {
        // While a download runs, the press is its cancel — a live control,
        // not a second job started by accident.
        if (downloading !== null) {
          event.preventDefault();
          void voiceModelDownloadCancel().catch(() => undefined);
          return;
        }
        handlers.onClick();
      }}
      className="flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-outline-soft px-3 text-sm text-chrome-neutral-200 transition-colors duration-200 ease-out hover:bg-chrome-zinc-800 hover:text-chrome-neutral-100 disabled:opacity-70"
    >
      {phase === "working" ? (
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      ) : (
        <Mic className="h-4 w-4" aria-hidden="true" />
      )}
      <span>{label}</span>
      {phase === "listening" && (
        <span
          aria-hidden="true"
          className="h-1.5 w-10 overflow-hidden rounded-full bg-chrome-zinc-700"
        >
          <span
            className="block h-full bg-chrome-neutral-100"
            style={{ width: `${Math.round(Math.min(1, Math.max(0, level)) * 100)}%` }}
          />
        </span>
      )}
    </button>
  );
}
