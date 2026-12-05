import { Notice } from "@/components/ui";
import { staffRunnabilityView } from "@/lib/scout/v2/runnability";

/** Staff review of a version the engine cannot submit yet. */
export function StaffRunnabilityNotice({ data }: { data: unknown }) {
  const view = staffRunnabilityView(data);
  if (!view) return null;
  return (
    <Notice tone="warn">
      {view.steps.length ? (
        <>
          <p className="font-semibold">These required steps can't run yet</p>
          <ul className="mt-2 grid gap-2">
            {view.steps.map((step) => (
              <li key={step.key || step.label}>
                <p>{step.label}</p>
                {step.key ? <p className="text-muted">{step.key}</p> : null}
                {step.reason ? <p>{step.reason}</p> : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {view.warnings.length ? (
        <>
          <p className={view.steps.length ? "mt-3 font-semibold" : "font-semibold"}>Other things to check</p>
          <ul className="mt-2 grid gap-1">
            {view.warnings.map((line) => <li key={line}>{line}</li>)}
          </ul>
        </>
      ) : null}
      {view.technical ? (
        <details className="mt-3">
          <summary>Technical detail</summary>
          <p className="mt-1">{view.technical}</p>
        </details>
      ) : null}
    </Notice>
  );
}
