import { getString } from "../../lib/i18n/index";
import { useEffect, useRef, useState } from "react";
import { Brain, X } from "lucide-react";
import { SensorySettings } from "./SensorySettings";
import { APP_TITLEBAR_HEIGHT } from "../../lib/platform";
import { useSurfaceLayout } from "../../lib/useSurfaceLayout";
import { usePlayerButton } from "../../lib/playerButtons";

const DEVIANT_CONSTRAINTS = { minWidth: 190, minHeight: 48, maxWidth: 280, maxHeight: 64, margin: 12 } as const;

export function DeviantControls() {
  // Off in Settings → Player buttons: the floating button goes away entirely.
  // The settings themselves stay reachable in Settings → Appearance.
  const showDeviantControls = usePlayerButton("deviantControls");
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  // Parks top-right under the title bar (fixes batch #17): the old bottom-right
  // spot sat on the music dock's right end and, on narrower windows, on the
  // Pencil edit icon of a custom theme's card — the last row of page content.
  // The dock lane below is kept clear by the surface clamp instead.
  const surface = useSurfaceLayout("deviant-controls", () => ({
    x: Math.max(12, window.innerWidth - 232),
    y: APP_TITLEBAR_HEIGHT + 12,
    width: 220,
    height: 52,
  }), DEVIANT_CONSTRAINTS, true);
  useEffect(() => {
    if (open) dialog.current?.showModal();
    else if (dialog.current?.open) dialog.current.close();
  }, [open]);
  if (!showDeviantControls) return null;
  return <div data-sensory-essential="true">
    <button ref={trigger} type="button" aria-haspopup="dialog" aria-expanded={open} aria-controls="deviant-controls-dialog"
      title={getString('sensory_dragControls')} onPointerDown={(event) => surface.beginMove(event, 4)} onKeyDown={surface.keyboardMove}
      onDoubleClick={() => { surface.reset(); setOpen(false); }}
      onClick={() => { if (!surface.consumeDragged()) setOpen(true); }}
      style={{ left: surface.layout.x, top: surface.layout.y, width: surface.layout.width, height: surface.layout.height }}
      className="fixed z-[550] flex touch-none items-center justify-center gap-2 rounded-full border border-outline-variant bg-surface-container px-4 py-3 text-sm text-on-surface focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
      <Brain size={18} aria-hidden="true" />{getString('sensory_controls')}
    </button>
    <dialog ref={dialog} id="deviant-controls-dialog" aria-label={getString('sensory_title')}
      onClose={() => { setOpen(false); trigger.current?.focus(); }} onCancel={() => setOpen(false)}
      onClick={(event) => { if (event.target === dialog.current) setOpen(false); }}
      className="m-auto max-h-[85vh] w-[min(32rem,95vw)] overflow-y-auto rounded-2xl border border-outline-variant bg-background p-5 text-on-surface">
      <button type="button" aria-label={getString('sensory_close')} onClick={() => setOpen(false)} className="mb-3 ms-auto flex rounded-full border border-outline-variant p-2"><X size={18} /></button>
      <SensorySettings />
      <p className="mt-4 text-xs text-on-surface-variant">{getString('sensory_shortcuts')}</p>
    </dialog>
  </div>;
}
