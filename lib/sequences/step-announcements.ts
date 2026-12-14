import type { Announcements, ScreenReaderInstructions } from "@dnd-kit/core";
import { laneLabel, stepTypeLabel, type SequenceStep } from "@/lib/sequences/model";

/** What screen readers hear while a step is dragged: the client's step and lane names, never internal keys. */
export const STEP_SCREEN_READER_INSTRUCTIONS: ScreenReaderInstructions = {
  draggable:
    "To pick up a step, press Space or Enter. Use the arrow keys to move it to another lane or next to another step. Press Space or Enter again to drop it, or Escape to cancel.",
};

type Id = string | number;

export function stepAnnouncements(steps: SequenceStep[], startMode?: string | null): Announcements {
  const byKey = (id: Id | undefined | null) => (id == null ? undefined : steps.find((step) => step.key === String(id)));
  const stepName = (id: Id | undefined | null) => {
    const step = byKey(id);
    if (!step) return "the step";
    return step.client_label.trim() || stepTypeLabel(step.type);
  };
  const laneOf = (id: Id) => {
    const text = String(id);
    if (text.startsWith("lane:")) return laneLabel(text.slice("lane:".length), startMode);
    const step = byKey(text);
    return step ? laneLabel(step.lane, startMode) : null;
  };
  const target = (activeId: Id, overId: Id | undefined | null): string | null => {
    if (overId == null || String(overId) === String(activeId)) return null;
    const text = String(overId);
    if (text.startsWith("lane:")) return `the ${laneOf(text)} lane`;
    if (!byKey(text)) return null;
    return `${stepName(text)}, in ${laneOf(text)}`;
  };

  return {
    onDragStart({ active }) {
      return `Picked up ${stepName(active.id)}.`;
    },
    onDragOver({ active, over }) {
      const where = target(active.id, over?.id);
      return where ? `${stepName(active.id)} is over ${where}.` : `${stepName(active.id)} is no longer over a lane.`;
    },
    onDragEnd({ active, over }) {
      const name = stepName(active.id);
      if (over == null || String(over.id) === String(active.id)) return `${name} was dropped where it was.`;
      const text = String(over.id);
      if (text.startsWith("lane:")) return `${name} was moved to the end of ${laneOf(text)}.`;
      if (!byKey(text)) return `${name} was dropped where it was.`;
      return `${name} was moved before ${stepName(text)}, in ${laneOf(text)}.`;
    },
    onDragCancel({ active }) {
      return `Moving cancelled. ${stepName(active.id)} is back where it was.`;
    },
  };
}
