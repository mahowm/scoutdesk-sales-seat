import { cx } from "@/components/ui";
import type { ContactNote, WarningBadge } from "@/lib/sales/enrichment";

/** Warnings from the engine: amber for a warning, grey for information. */
export function WarningBadges({ badges }: { badges: WarningBadge[] }) {
  if (badges.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Things to know about this company">
      {badges.map((badge) => (
        <li
          key={badge.code}
          title={badge.title}
          data-level={badge.level}
          className={cx(
            "rounded-full px-3 py-1 text-sm font-semibold [overflow-wrap:anywhere]",
            badge.tone === "warn" ? "bg-warn-bg text-warn" : "bg-paper text-muted",
          )}
        >
          {badge.label}
        </li>
      ))}
    </ul>
  );
}

/** The engine's note about emailing this company, shown next to the email. */
export function ContactNoteLine({ note }: { note: ContactNote | null }) {
  if (!note) return null;
  return (
    <span
      data-tone={note.tone}
      className={cx(
        "mt-1 block text-sm [overflow-wrap:anywhere]",
        note.tone === "warn" ? "text-warn" : "text-muted",
      )}
    >
      {note.text}
    </span>
  );
}
