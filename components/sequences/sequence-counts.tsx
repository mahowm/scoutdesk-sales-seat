import Link from "next/link";
import { SEQUENCE_COUNT_WINDOW, sequenceCountView, type SequenceCard } from "@/lib/sequences/model";

/** Pipeline and ready counts. The ready line links to Leads only when it is above zero. */
export function SequenceCounts({ card }: { card: Pick<SequenceCard, "status" | "leads_last_30_days" | "in_pipeline_last_30_days" | "ready_last_30_days"> }) {
  const view = sequenceCountView(card);
  if (!view) return null;
  if (view.kind === "fallback") return <p className="mt-1 text-sm">{view.text}</p>;
  return (
    <div className="mt-2">
      <p className="text-xs text-muted">{SEQUENCE_COUNT_WINDOW}</p>
      <p className="mt-1 text-sm">{view.pipeline}</p>
      {view.readyHref ? (
        <Link href={view.readyHref} className="mt-1 inline-block text-sm underline-offset-2 hover:underline">{view.ready}</Link>
      ) : (
        <p className="mt-1 text-sm">{view.ready}</p>
      )}
    </div>
  );
}
