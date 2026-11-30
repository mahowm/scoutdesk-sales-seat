"use client";

import { useState } from "react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { Button } from "@/components/ui";
import { moveStep, newStepKey, stepTypeLabel, type SequenceStep } from "@/lib/sequences/model";
import { cx } from "@/components/ui";

export function StepEditor({
  steps,
  disabled,
  onChange,
}: {
  steps: SequenceStep[];
  disabled: boolean;
  onChange: (steps: SequenceStep[]) => void;
}) {
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
    useSensor(KeyboardSensor),
  );
  const active = steps.find((step) => step.key === activeKey) ?? null;

  function onDragEnd(event: DragEndEvent) {
    setActiveKey(null);
    if (disabled || !event.over) return;
    onChange(moveStep(steps, String(event.active.id), String(event.over.id)));
  }

  return (
    <div className="grid gap-3">
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={(event: DragStartEvent) => setActiveKey(String(event.active.id))}
        onDragEnd={onDragEnd}
        onDragCancel={() => setActiveKey(null)}
      >
        <ol className="grid gap-2">
          {steps.map((step) => (
            <StepRow
              key={step.key}
              step={step}
              disabled={disabled}
              onLabel={(client_label) => onChange(steps.map((item) => item.key === step.key ? { ...item, client_label } : item))}
              onRemove={() => onChange(steps.filter((item) => item.key !== step.key))}
            />
          ))}
        </ol>
        <DragOverlay>
          {active ? <div className="card px-3 py-2 text-sm shadow-lg">{active.client_label}</div> : null}
        </DragOverlay>
      </DndContext>
      {disabled ? null : (
        <Button
          type="button"
          variant="secondary"
          onClick={() => onChange([...steps, {
            key: newStepKey(steps),
            lane: "main",
            type: "qualify",
            client_label: "New check",
            client_settings: {},
          }])}
        >
          Add a check
        </Button>
      )}
      <p className="sr-only">Drag a step by its handle, or use the keyboard to pick it up and move it.</p>
    </div>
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
        <p className="text-xs uppercase tracking-wide text-muted">{stepTypeLabel(step.type)}</p>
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
