import { runnabilityChip, type RunnabilityStatus } from "@/lib/scout/v2/pipeline-settings";

/** Staff chip on one approval-view step. The words come from the placeholder type. */
export function RunnabilityStatusChip({ status }: { status: RunnabilityStatus }) {
  return <span data-runnability={status} className="rounded-full bg-sky px-2 py-0.5 text-xs font-semibold">{runnabilityChip(status)}</span>;
}
