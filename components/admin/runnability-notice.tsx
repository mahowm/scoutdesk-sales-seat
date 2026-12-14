import { plainStaffReason } from "@/lib/admin/staff-wording";
import { staffPlainReason, runnabilityChip, stepsStillToConnect, type RunnabilityStatus, type StepRunnabilityInfo } from "@/lib/scout/v2/pipeline-settings";
import { heldLeadLine } from "@/lib/scout/v2/runnability";

/** Staff chip on one approval-view step. */
export function RunnabilityStatusChip({ status, team = false }: { status: RunnabilityStatus; team?: boolean }) {
  const label = team ? "Handled by our team" : runnabilityChip(status);
  return <span data-runnability={team ? "your_team" : status} className="rounded-full bg-sky px-2 py-0.5 text-xs font-semibold">{label}</span>;
}

/** Neutral staff list. Connector codes and engine wording stay off the screen. */
export function BuildPlanList({
  steps,
  heldByStep = {},
  framed = true,
}: {
  steps: StepRunnabilityInfo[];
  heldByStep?: Record<string, number>;
  /** False when the list already sits inside the pipeline card. */
  framed?: boolean;
}) {
  const shown = stepsStillToConnect(steps);
  if (shown.length === 0) return null;
  return (
    <section className={framed ? "card grid gap-2 p-4" : "grid gap-2"} aria-label="Steps still to connect or build">
      <h3 className="font-semibold">Steps still to connect or build</h3>
      <ul className="grid gap-2">
        {shown.map((step) => {
          const reason = plainStaffReason(step.reason)
            || staffPlainReason(step.reason)
            || (step.status === "pending_connect"
              ? "This step is waiting to connect."
              : "We need to build this source before it runs.");
          const held = heldByStep[step.step_key] ?? 0;
          return (
            <li key={step.step_key}>
              <p className="text-sm font-semibold">{step.client_label || "Step"} <RunnabilityStatusChip status={step.status} team={step.team} /></p>
              {reason ? <p className="text-sm text-muted">{reason}</p> : null}
              {held > 0 ? <p className="text-sm">{heldLeadLine(held)}</p> : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
