import type { DiffAction, SeqDiffStep, UnexplainedRemoval } from "@/lib/sequences/edit-guard";

const ACTION_LABEL: Record<DiffAction, string> = {
  add: "Added",
  change: "Changed",
  move: "Moved",
  keep: "Kept",
  remove: "Removed",
};

function stepClass(action: DiffAction): string {
  if (action === "add") return "bg-moss text-pine";
  if (action === "change") return "bg-warn-bg text-warn";
  if (action === "remove") return "bg-danger-bg text-danger";
  return "text-muted";
}

export function SequenceDiffList({ summary, steps }: { summary: string; steps: SeqDiffStep[] }) {
  if (!summary && steps.length === 0) return null;
  return (
    <section className="grid gap-2" aria-label="Changes from the live lead pipeline">
      {summary ? <p className="text-sm">{summary}</p> : null}
      {steps.length > 0 ? (
        <ul className="grid gap-2">
          {steps.map((step) => (
            <li key={`${step.action}-${step.key}`} className={`rounded-xl px-3 py-2 text-sm [overflow-wrap:anywhere] ${stepClass(step.action)}`}>
              <span className="font-semibold">{ACTION_LABEL[step.action]}</span>
              {` ${step.label}`}
              {step.action === "change" && step.changedFields.length > 0 ? `: ${step.changedFields.join(", ")}` : ""}
              {step.action === "remove" && step.reason ? ` — ${step.reason}` : ""}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

export function RemovalTicks({
  items,
  ticked,
  onToggle,
}: {
  items: UnexplainedRemoval[];
  ticked: readonly string[];
  onToggle: (id: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <fieldset className="grid gap-2">
      <legend className="text-sm font-semibold">Tick each removal before this lead pipeline can go live.</legend>
      {items.map((item) => (
        <label key={item.id} className="flex min-h-11 items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1 h-5 w-5 shrink-0"
            checked={ticked.includes(item.id)}
            onChange={() => onToggle(item.id)}
          />
          <span className="[overflow-wrap:anywhere]">{item.text}</span>
        </label>
      ))}
    </fieldset>
  );
}
