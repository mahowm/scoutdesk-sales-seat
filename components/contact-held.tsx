import { GlanceIcons } from "@/components/admin/glance-icons";
import type { GlanceCounts, LinkedInProfile } from "@/lib/admin/bdm-lead";
import { CONTACT_HELD_LINE, glanceForFit, type ContactState } from "@/lib/sales/fit";

export function ContactHeld({ state }: { state: ContactState }) {
  if (state !== "held") return null;
  return <p className="text-sm text-muted">{CONTACT_HELD_LINE}</p>;
}

/** Personal counts stay hidden until fit is confirmed. The office switchboard stays. */
export function FitGlance({
  state,
  counts,
  profiles = [],
}: {
  state: ContactState;
  counts: GlanceCounts;
  profiles?: LinkedInProfile[];
}) {
  if (state === "pending") return null;
  if (state === "open") return <GlanceIcons counts={counts} profiles={profiles} />;
  return (
    <div className="grid gap-1">
      {counts.switchboards ? <GlanceIcons counts={glanceForFit(counts, false)} profiles={[]} personal={false} /> : null}
      <ContactHeld state="held" />
    </div>
  );
}
