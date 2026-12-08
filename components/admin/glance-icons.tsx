"use client";

import { useState } from "react";
import type { GlanceCounts, GlanceKey, LinkedInProfile } from "@/lib/admin/bdm-lead";
import { PageScrollLock } from "@/components/admin/scroll-lock";
import { cx } from "@/components/ui";

const LABELS: Record<GlanceKey, string> = {
  decisionMakers: "Decision-makers",
  linkedin: "LinkedIn profiles",
  verifiedEmails: "Verified emails",
  callableMobiles: "Callable mobiles",
  switchboards: "Office switchboard",
  withheldPhones: "Phones withheld",
};

export function GlanceIcons({ counts, profiles, personal = true }: { counts: GlanceCounts; profiles: LinkedInProfile[]; personal?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="At a glance" onClick={(event) => event.stopPropagation()}>
      {personal ? <Stat kind="decisionMakers" count={counts.decisionMakers} /> : null}
      {personal ? <Stat kind="linkedin" count={counts.linkedin} onClick={counts.linkedin ? () => setOpen(true) : undefined} /> : null}
      {personal ? <Stat kind="verifiedEmails" count={counts.verifiedEmails} /> : null}
      {personal ? <Stat kind="callableMobiles" count={counts.callableMobiles} /> : null}
      <Stat kind="switchboards" count={counts.switchboards} />
      {personal ? <Stat kind="withheldPhones" count={counts.withheldPhones} /> : null}
      {open ? (
        <div className="fixed inset-0 z-50 grid place-items-end overflow-y-auto overscroll-none bg-ink/40 p-4 touch-pan-y sm:place-items-center" role="presentation" onClick={() => setOpen(false)}>
          <PageScrollLock />
          <div role="dialog" aria-modal="true" aria-label="LinkedIn profiles" className="card max-h-[70vh] w-full max-w-md overflow-auto p-4" onClick={(event) => event.stopPropagation()}>
            <h3 className="font-semibold">LinkedIn profiles</h3>
            {profiles.length === 0 ? (
              <p className="mt-2 text-sm text-muted">The summary has a count, and the profile links load with the full lead.</p>
            ) : (
              <ul className="mt-3 grid gap-2 text-sm">
                {profiles.map((profile) => (
                  <li key={profile.url}>
                    <a className="font-semibold text-copper underline-offset-2 hover:underline" href={profile.url} target="_blank" rel="noreferrer">
                      {profile.name}
                    </a>
                  </li>
                ))}
              </ul>
            )}
            <button type="button" className="btn btn-secondary mt-4" onClick={() => setOpen(false)}>Close</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Stat({ kind, count, onClick }: { kind: GlanceKey; count: number | null; onClick?: () => void }) {
  const label = LABELS[kind];
  const quiet = count == null || count === 0;
  const className = cx(
    "inline-flex min-h-11 items-center gap-1 rounded-full border px-2.5 text-sm font-semibold",
    quiet ? "border-line text-muted" : "border-ink/15 bg-paper text-ink",
  );
  const aria = count == null ? `${label}, still loading` : `${count} ${label}`;
  const body = (
    <>
      <Glyph kind={kind} />
      <span>{count == null ? "…" : count}</span>
    </>
  );
  if (onClick) {
    return (
      <button type="button" className={className} aria-label={`${aria}. Open the list.`} title={label} onClick={onClick}>
        {body}
      </button>
    );
  }
  return (
    <span className={className} aria-label={aria} title={label}>
      {body}
    </span>
  );
}

function Glyph({ kind }: { kind: GlanceKey }) {
  const common = { width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.5, "aria-hidden": true as const };
  if (kind === "decisionMakers") {
    return (
      <svg {...common}>
        <circle cx="6" cy="5" r="2" />
        <circle cx="11" cy="6" r="1.6" />
        <path d="M2.5 13c.4-2 1.8-3 3.5-3s3.1 1 3.5 3M10 10.2c1.2.1 2.2.8 2.6 2.3" />
      </svg>
    );
  }
  if (kind === "linkedin") {
    return (
      <svg {...common}>
        <rect x="2" y="2" width="12" height="12" rx="2" />
        <path d="M5 7v4M5 5.2h.01M8 11V8.2c0-.8.7-1.2 1.4-1.2.8 0 1.1.6 1.1 1.4V11" />
      </svg>
    );
  }
  if (kind === "verifiedEmails") {
    return (
      <svg {...common}>
        <rect x="2" y="3.5" width="12" height="9" rx="1.5" />
        <path d="M3 5l5 3.5L13 5" />
      </svg>
    );
  }
  if (kind === "callableMobiles") {
    return (
      <svg {...common}>
        <rect x="5" y="2" width="6" height="12" rx="1.5" />
        <path d="M7 12.5h2" />
      </svg>
    );
  }
  if (kind === "switchboards") {
    return (
      <svg {...common}>
        <path d="M3 13V6l5-3 5 3v7" />
        <path d="M7 13V9h2v4" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <rect x="5" y="2" width="6" height="12" rx="1.5" />
      <path d="M3 3l10 10" />
    </svg>
  );
}
