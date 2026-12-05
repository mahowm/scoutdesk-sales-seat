import { createHash } from "node:crypto";

export type SavedSequence = { ref: string; label: string; steps: string[]; submitted: boolean };

export type SaveMemory = {
  recall(userId: string, sessionId: string, handoffHash: string): Promise<SavedSequence[] | null>;
  recallSession(userId: string, sessionId: string): Promise<SavedSequence[] | null>;
  remember(userId: string, sessionId: string, handoffHash: string, saved: SavedSequence[]): Promise<void>;
};

export function handoffHash(input: unknown): string {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

export function sessionSaveKey(userId: string, sessionId: string): string {
  return `idem/${userId}/session/${sessionId}`;
}

export function handoffSaveKey(userId: string, hash: string): string {
  return `idem/${userId}/handoff/${hash}`;
}

export type WebsiteNote = { url: string; brief: string };

export function sessionWebsiteKey(userId: string, sessionId: string): string {
  return `site/${userId}/session/${sessionId}`;
}

export type WebsiteMemory = {
  recall(userId: string, sessionId: string): Promise<WebsiteNote | null>;
  remember(userId: string, sessionId: string, note: WebsiteNote): Promise<void>;
};

export function websiteMemoryFrom(store: ScoutStore): WebsiteMemory {
  return {
    async recall(userId, sessionId) {
      if (!sessionId) return null;
      const found = await store.get(sessionWebsiteKey(userId, sessionId)) as WebsiteNote | null;
      if (!found || typeof found.url !== "string" || typeof found.brief !== "string" || !found.brief.trim()) return null;
      return { url: found.url, brief: found.brief };
    },
    async remember(userId, sessionId, note) {
      if (!sessionId || !note.brief.trim()) return;
      await store.set(sessionWebsiteKey(userId, sessionId), { url: note.url, brief: note.brief });
    },
  };
}

export type ScoutStore = {
  get(key: string): Promise<unknown | null>;
  set(key: string, value: unknown): Promise<void>;
  /** Creates the key only when it is absent. "exists" means another value is already there. */
  setIfNew?(key: string, value: unknown): Promise<"created" | "exists">;
};

export function memoryStore(): ScoutStore {
  const map = new Map<string, unknown>();
  return {
    async get(key) {
      return map.has(key) ? map.get(key) ?? null : null;
    },
    async set(key, value) {
      map.set(key, structuredClone(value));
    },
    async setIfNew(key, value) {
      const current = map.get(key);
      if (current !== undefined && current !== "" && current !== null) return "exists";
      map.set(key, structuredClone(value));
      return "created";
    },
  };
}

export function saveMemoryFrom(store: ScoutStore): SaveMemory {
  return {
    async recall(userId, sessionId, hash) {
      const bySession = sessionId ? await store.get(sessionSaveKey(userId, sessionId)) : null;
      const found = (bySession ?? await store.get(handoffSaveKey(userId, hash))) as { saved?: SavedSequence[] } | null;
      return found?.saved?.length ? found.saved : null;
    },
    async recallSession(userId, sessionId) {
      if (!sessionId) return null;
      const found = await store.get(sessionSaveKey(userId, sessionId)) as { saved?: SavedSequence[] } | null;
      return found?.saved?.length ? found.saved : null;
    },
    async remember(userId, sessionId, hash, saved) {
      const record = { saved };
      if (sessionId) await store.set(sessionSaveKey(userId, sessionId), record);
      await store.set(handoffSaveKey(userId, hash), record);
    },
  };
}
