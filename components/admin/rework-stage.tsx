"use client";

import { REWORK_STAGES, type ReworkStage } from "@/lib/admin/signoff";

/** Where a sent-back lead should go. Rewrite the message is selected unless the caller says otherwise. */
export function ReworkStageChoice({
  value,
  onChange,
}: {
  value: ReworkStage;
  onChange: (value: ReworkStage) => void;
}) {
  return (
    <fieldset>
      <legend className="text-sm font-semibold">Send back to</legend>
      <div className="mt-2 grid gap-2">
        {REWORK_STAGES.map((stage) => (
          <label key={stage.id} className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="radio"
              name="rework-stage"
              value={stage.id}
              checked={value === stage.id}
              onChange={() => onChange(stage.id)}
            />
            {stage.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
