import type { ScoutStore } from "@/lib/scout/idempotency";
import { SEARCH_CAP } from "@/lib/scout/v2/signals";

/** Homework and the search count for one chat. Searches stay for the session even when the company changes. */
export type SessionHomework = {
  domain: string;
  industryKey: string;
  shortlist: unknown[];
  facts: unknown[];
  searches: number;
  /** Confirmed later into an empty profile field. Keyed by memory update id. */
  profileFacts?: Record<string, { factKey: string; value: string }>;
  /** Last target list whose areas we could use. An unknown area must not replace it. */
  listSpec?: Record<string, unknown>;
  /** Last full draft. A later update merges onto this instead of replacing it. */
  sequence?: Record<string, unknown>;
};

/** Once a session has homework, it is not run again, even if the site or industry changes later. */
export function homeworkIsFresh(
  cached: Pick<SessionHomework, "domain" | "industryKey"> | null,
  input: { domain: string; industryKey: string },
): boolean {
  void input;
  return cached !== null;
}

/** A search the database accepted counts for the rest of the session. A refused call does not. */
export function countedSearch(searches: number, called: boolean): number {
  if (!called || searches >= SEARCH_CAP) return searches;
  return searches + 1;
}

export function sessionHomeworkKey(userId: string, sessionId: string): string {
  return `homework/${userId}/session/${sessionId}`;
}

export type HomeworkMemory = {
  recall(userId: string, sessionId: string): Promise<SessionHomework | null>;
  remember(userId: string, sessionId: string, note: SessionHomework): Promise<void>;
};

export function homeworkMemoryFrom(store: ScoutStore): HomeworkMemory {
  return {
    async recall(userId, sessionId) {
      if (!sessionId) return null;
      const found = await store.get(sessionHomeworkKey(userId, sessionId)) as Partial<SessionHomework> | null;
      if (!found || !Array.isArray(found.shortlist) || !Array.isArray(found.facts) || typeof found.searches !== "number") return null;
      return {
        domain: typeof found.domain === "string" ? found.domain : "",
        industryKey: typeof found.industryKey === "string" ? found.industryKey : "",
        shortlist: found.shortlist,
        facts: found.facts,
        searches: found.searches,
        profileFacts: found.profileFacts && typeof found.profileFacts === "object" && !Array.isArray(found.profileFacts)
          ? found.profileFacts as SessionHomework["profileFacts"]
          : {},
        ...(found.listSpec && typeof found.listSpec === "object" && !Array.isArray(found.listSpec)
          ? { listSpec: found.listSpec }
          : {}),
        ...(found.sequence && typeof found.sequence === "object" && !Array.isArray(found.sequence)
          ? { sequence: found.sequence }
          : {}),
      };
    },
    async remember(userId, sessionId, note) {
      if (!sessionId) return;
      await store.set(sessionHomeworkKey(userId, sessionId), {
        domain: note.domain,
        industryKey: note.industryKey,
        shortlist: note.shortlist,
        facts: note.facts,
        searches: note.searches,
        profileFacts: note.profileFacts ?? {},
        ...(note.listSpec ? { listSpec: note.listSpec } : {}),
        ...(note.sequence ? { sequence: note.sequence } : {}),
      });
    },
  };
}
