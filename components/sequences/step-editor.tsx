"use client";

import { useMemo, useState } from "react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCorners,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { Button } from "@/components/ui";
import { LANES, STEP_TYPES, laneLabel, newStepKey, placeStep, stepTypeLabel, type SequenceStep, type StepTypeId } from "@/lib/sequences/model";
import { clientSetupLine } from "@/lib/scout/v2/setup";
import { STEP_SCREEN_READER_INSTRUCTIONS, stepAnnouncements } from "@/lib/sequences/step-announcements";
import { cx } from "@/components/ui";

export function StepEditor({
  steps,
  disabled,
  onChange,
  onRemove,
  startMode = null,
}: {
  steps: SequenceStep[];
  disabled: boolean;
  onChange: (steps: SequenceStep[]) => void;
  /** When set, removing a step is the parent's job, so a saved step can ask for a reason. */
  onRemove?: (key: string) => void;
  startMode?: string | null;
}) {
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [addType, setAddType] = useState<StepTypeId>("qualify");
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
    useSensor(KeyboardSensor),
  );
  const active = steps.find((step) => step.key === activeKey) ?? null;
  const accessibility = useMemo(
    () => ({ announcements: stepAnnouncements(steps, startMode), screenReaderInstructions: STEP_SCREEN_READER_INSTRUCTIONS }),
    [steps, startMode],
  );

  function onDragEnd(event: DragEndEvent) {
    setActiveKey(null);
    if (disabled || !event.over) return;
    onChange(placeStep(steps, String(event.active.id), String(event.over.id)));
  }

  function addStep(lane: string) {
    onChange([...steps, {
      key: newStepKey(steps),
      lane,
      type: addType,
      client_label: stepTypeLabel(addType),
      client_settings: {},
    }]);
  }

  return (
    <div className="grid gap-4">
      {disabled ? null : (
        <label className="flex flex-wrap items-center gap-2 text-sm">
          <span>Add a step</span>
          <select className="select" value={addType} onChange={(event) => setAddType(event.target.value as StepTypeId)} aria-label="Step type">
            {STEP_TYPES.map((item) => (
              <option key={item.id} value={item.id}>{item.label}</option>
            ))}
          </select>
        </label>
      )}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        accessibility={accessibility}
        onDragStart={(event: DragStartEvent) => setActiveKey(String(event.active.id))}
        onDragEnd={onDragEnd}
        onDragCancel={() => setActiveKey(null)}
      >
        {LANES.map((lane) => (
          <Lane
            key={lane.id}
            id={lane.id}
            label={laneLabel(lane.id, startMode)}
            steps={steps.filter((step) => step.lane === lane.id)}
            disabled={disabled}
            onLabel={(key, client_label) => onChange(steps.map((item) => item.key === key ? { ...item, client_label } : item))}
            onRemove={(key) => (onRemove ? onRemove(key) : onChange(steps.filter((item) => item.key !== key)))}
            onAdd={() => addStep(lane.id)}
          />
        ))}
        <DragOverlay>
          {active ? <div className="card px-3 py-2 text-sm shadow-lg">{active.client_label}</div> : null}
        </DragOverlay>
      </DndContext>
      <p className="sr-only">Drag a step by its handle into another lane, or use the keyboard to pick it up and move it.</p>
    </div>
  );
}

function Lane({
  id,
  label,
  steps,
  disabled,
  onLabel,
  onRemove,
  onAdd,
}: {
  id: string;
  label: string;
  steps: SequenceStep[];
  disabled: boolean;
  onLabel: (key: string, label: string) => void;
  onRemove: (key: string) => void;
  onAdd: () => void;
}) {
  const droppable = useDroppable({ id: `lane:${id}`, disabled });
  return (
    <section
      ref={droppable.setNodeRef}
      className={cx("rounded-xl border border-line p-3", droppable.isOver && "outline outline-2 outline-copper")}
    >
      <h3 className="font-serif text-xl">{label}</h3>
      <ol className="mt-2 grid gap-2">
        {steps.length === 0 ? <li className="text-sm text-muted">Nothing in this lane yet.</li> : null}
        {steps.map((step) => (
          <StepRow
            key={step.key}
            step={step}
            disabled={disabled}
            onLabel={(client_label) => onLabel(step.key, client_label)}
            onRemove={() => onRemove(step.key)}
          />
        ))}
      </ol>
      {disabled ? null : (
        <Button type="button" variant="secondary" className="mt-2" onClick={onAdd}>Add step</Button>
      )}
    </section>
  );
}

function StepRow({
  step,
  disabled,
  onLabel,
  onRemove,
}: {
  step: SequenceStep;
  disabled: boolean;
  onLabel: (label: string) => void;
  onRemove: () => void;
}) {
  const draggable = useDraggable({ id: step.key, disabled });
  const droppable = useDroppable({ id: step.key, disabled });
  return (
    <li
      ref={(node) => {
        droppable.setNodeRef(node);
        draggable.setNodeRef(node);
      }}
      className={cx("card flex items-start gap-2 p-3", droppable.isOver && "outline outline-2 outline-copper")}
      style={draggable.transform ? { transform: `translate3d(${draggable.transform.x}px, ${draggable.transform.y}px, 0)` } : undefined}
    >
      <button
        type="button"
        className="mt-2 cursor-grab px-1 text-muted disabled:cursor-not-allowed"
        aria-label={`Move ${step.client_label}`}
        disabled={disabled}
        {...draggable.attributes}
        {...draggable.listeners}
      >
        ::
      </button>
      <div className="min-w-0 flex-1">
        {step.type === "watchlist" ? null : <p className="text-xs uppercase tracking-wide text-muted">{stepTypeLabel(step.type)}</p>}
        {step.type === "watchlist" && typeof step.client_settings.summary === "string" && step.client_settings.summary.trim() ? (
          <p className="text-sm">{step.client_settings.summary}</p>
        ) : null}
        {clientSetupLine(step) ? <p className="mt-1 text-sm text-muted">{clientSetupLine(step)}</p> : null}
        <input
          className="input mt-1"
          value={step.client_label}
          disabled={disabled}
          aria-label="Step name"
          onChange={(event) => onLabel(event.target.value)}
        />
      </div>
      {disabled ? null : (
        <button type="button" className="text-sm text-muted underline-offset-2 hover:underline" onClick={onRemove}>
          Remove
        </button>
      )}
    </li>
  );
}
