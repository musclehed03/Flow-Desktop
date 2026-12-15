import { createContext, useContext, useState, type CSSProperties, type ReactNode } from "react";
import { motion } from "framer-motion";

import { getToolbarButtonMetrics, type ToolbarButtonMetrics, type ToolbarDensity } from "../../../lib/music/playerLayout";

/**
 * The full player's top row as an M3 Expressive button group, after Android's player controls:
 * every button sits on its own tonal container, so the row reads on a bright cover too, and the
 * pressed one widens and squares its corners while its neighbours give way, on an elastic spring.
 */

// Android's elastic spec: damping ratio 0.62 at stiffness 720.
const ELASTIC = { type: "spring", stiffness: 720, damping: 2 * 0.62 * Math.sqrt(720), mass: 1 } as const;
const DEFAULT_METRICS = getToolbarButtonMetrics("regular");

/** The button inside an item: it fills the item and takes the item's animated corners. */
export const GROUP_BUTTON =
  "grid h-[var(--group-item-size,2.75rem)] w-full place-items-center rounded-[var(--group-corner)] bg-[var(--player-tonal)] text-[var(--player-ink)] transition-colors duration-200 ease-out hover:bg-[var(--player-tonal-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--player-primary)]";
/** A switched-on toggle fills with the control colour, as the play button does, so it stands out from the row. */
export const GROUP_BUTTON_ACTIVE =
  "grid h-[var(--group-item-size,2.75rem)] w-full place-items-center rounded-[var(--group-corner)] bg-[var(--player-primary)] text-[var(--player-on-primary)] transition-colors duration-200 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--player-primary)]";
/** HapticButton's own shrink is left out: here the press is the width and shape. */
export const NO_TAP_SCALE = { scale: 1 };

const GroupContext = createContext<{
  pressed: string | null;
  setPressed: (update: (id: string | null) => string | null) => void;
  metrics: ToolbarButtonMetrics;
}>({
  pressed: null,
  setPressed: () => {},
  metrics: DEFAULT_METRICS,
});

export function PlayerButtonGroup({
  children,
  className = "",
  density = "regular",
  wrap = false,
}: {
  children: ReactNode;
  className?: string;
  density?: ToolbarDensity;
  wrap?: boolean;
}) {
  const [pressed, setPressed] = useState<string | null>(null);
  const metrics = getToolbarButtonMetrics(density);
  const style = { "--group-item-size": `${metrics.size}px` } as CSSProperties;
  return (
    <GroupContext.Provider value={{ pressed, setPressed, metrics }}>
      <div
        role="group"
        data-toolbar-density={density}
        data-toolbar-wrap={wrap ? "true" : "false"}
        style={style}
        className={`flex items-center ${density === "tight" ? "gap-1" : "gap-1.5"} ${wrap ? "flex-wrap" : "flex-nowrap"} ${className}`}
      >
        {children}
      </div>
    </GroupContext.Provider>
  );
}

/** One slot of the group. Anything can sit in it; an item whose button renders nothing takes no space. */
export function GroupItem({ id, children, className = "" }: { id: string; children: ReactNode; className?: string }) {
  const { pressed, setPressed, metrics } = useContext(GroupContext);
  const isPressed = pressed === id;
  const release = () => setPressed((current) => (current === id ? null : current));
  return (
    <motion.div
      initial={false}
      animate={{
        width: isPressed ? metrics.pressed : pressed ? metrics.givingWay : metrics.size,
        height: metrics.size,
        "--group-corner": `${isPressed ? metrics.pressedCorner : metrics.round}px`,
      }}
      transition={ELASTIC}
      // Only the slot's own button presses it: a menu or popover it opens is drawn inside the slot too.
      onPointerDown={(event) => {
        const trigger = event.currentTarget.querySelector("button");
        if (trigger?.contains(event.target as Node)) setPressed(() => id);
      }}
      onPointerUp={release}
      onPointerLeave={release}
      onPointerCancel={release}
      data-pressed={isPressed || undefined}
      className={`relative shrink-0 empty:hidden ${className}`}
    >
      {children}
    </motion.div>
  );
}
