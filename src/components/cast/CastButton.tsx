import { useState } from "react";
import { Cast } from "lucide-react";

import { alignToEnd } from "../../lib/direction";
import type { CastMediaKind } from "../../lib/cast/metadata";
import { useCastStore } from "../../store/useCastStore";
import { AnchoredPortalMenu, type MenuAnchor } from "../ui/AnchoredPortalMenu";
import { CastDevicePicker } from "./CastDevicePicker";

interface CastButtonProps {
  className: string;
  iconSize?: number;
  preferredKind?: CastMediaKind;
}

export function CastButton({ className, iconSize = 18, preferredKind }: CastButtonProps) {
  const connectionState = useCastStore((s) => s.connectionState);
  const activeDevice = useCastStore((s) => s.activeDevice);
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null);

  const isConnected = connectionState === "connected";
  const label = isConnected && activeDevice
    ? `Casting to ${activeDevice.name}`
    : "Cast to Chromecast";

  return (
    <>
      <button
        type="button"
        data-sheet-drag-ignore
        aria-label={label}
        aria-expanded={anchor !== null}
        aria-pressed={isConnected}
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          setAnchor(
            anchor
              ? null
              : {
                  top: rect.bottom + 12,
                  ...alignToEnd(rect),
                  flipBottom: rect.top - 12,
                },
          );
        }}
        className={`${className} ${
          isConnected
            ? "border border-chrome-neutral-100 text-[var(--color-primary)]"
            : anchor
              ? "text-[var(--color-primary)]"
              : ""
        }`}
      >
        <Cast style={{ width: iconSize, height: iconSize }} aria-hidden />
      </button>
      {anchor && (
        <AnchoredPortalMenu
          anchor={anchor}
          onClose={() => setAnchor(null)}
          closeOnScroll={false}
          className="z-[75]"
        >
          <CastDevicePicker onClose={() => setAnchor(null)} preferredKind={preferredKind} />
        </AnchoredPortalMenu>
      )}
    </>
  );
}
