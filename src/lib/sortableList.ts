import {
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { CSS, type Transform } from "@dnd-kit/utilities";

// Module constants, not inline literals: useSensor memoizes on its options object, so a
// fresh literal per render hands DndContext a fresh sensor set every time, its internal
// context churns, and every sortable row re-renders (defeating row memoization wholesale).
const POINTER_SENSOR_OPTIONS = { activationConstraint: { distance: 6 } };
const KEYBOARD_SENSOR_OPTIONS = { coordinateGetter: sortableKeyboardCoordinates };

export function useListDragSensors() {
  return useSensors(
    useSensor(PointerSensor, POINTER_SENSOR_OPTIONS),
    useSensor(KeyboardSensor, KEYBOARD_SENSOR_OPTIONS),
  );
}

/** Translate only: CSS.Transform also scales, stretching a row to its neighbour's size. */
export const sortableRowStyle = (
  transform: Transform | null,
  transition: string | undefined,
) => ({
  transform: CSS.Translate.toString(transform),
  transition,
});

/** Resolve a drag-end event to `[fromIndex, toIndex]` within `ids`, or null. */
export function resolveDragMove(
  event: DragEndEvent,
  ids: string[],
): [number, number] | null {
  const { active, over } = event;
  if (!over || active.id === over.id) return null;
  const from = ids.indexOf(String(active.id));
  const to = ids.indexOf(String(over.id));
  if (from < 0 || to < 0) return null;
  return [from, to];
}
