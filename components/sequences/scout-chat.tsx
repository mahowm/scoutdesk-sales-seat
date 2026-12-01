"use client";

import { useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ScoutBuild } from "@/components/sequences/scout-build";
import { Button } from "@/components/ui";
import { stripForClient } from "@/lib/scout/redact";

type ChatMessage = { role: "user" | "assistant"; content: string };
type SavedSequence = { ref: string; label: string; steps: string[] };

function storageKey(userId: string, clientId: string) {
  return `sd-scout-chat:${userId}:${clientId}`;
}

function sessionKey(userId: string, clientId: string) {
  return `sd-scout-session:${userId}:${clientId}`;
}

function scoutSessionId(userId: string, clientId: string): string {
  const existing = localStorage.getItem(sessionKey(userId, clientId));
  if (existing) return existing;
  const created = crypto.randomUUID();
  localStorage.setItem(sessionKey(userId, clientId), created);
  return created;
}

function readStored(userId: string, clientId: string): ChatMessage[] {
  if (!userId || !clientId || typeof localStorage === "undefined") return [];
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey(userId, clientId)) || "[]") as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item) => {
      const row = item && typeof item === "object" ? item as { role?: unknown; content?: unknown } : null;
      const role = row?.role === "assistant" ? "assistant" : row?.role === "user" ? "user" : null;
      const content = typeof row?.content === "string" ? stripForClient(row.content) : "";
      return role && content ? [{ role, content }] : [];
    });
  } catch {
    return [];
  }
}

export function ScoutChat({
  supabase,
  userId,
  clientId,
  actAsSession,
  onClose,
  onManual,
  onSaved,
}: {
  supabase: SupabaseClient;
  userId: string;
  clientId: string;
  actAsSession: string | null;
  onClose: () => void;
  onManual: () => void;
  onSaved: () => void;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [building, setBuilding] = useState(false);
  const [manualOffer, setManualOffer] = useState(false);
  const [steps, setSteps] = useState<string[]>([]);
  const started = useRef(false);
  const scroller = useRef<HTMLDivElement | null>(null);

  function remember(next: ChatMessage[]) {
    setMessages(next);
    if (userId && clientId) localStorage.setItem(storageKey(userId, clientId), JSON.stringify(next));
  }

  function applyReply(history: ChatMessage[], body: { reply?: string; manual?: boolean; handoff?: boolean; sequences?: SavedSequence[] }) {
    const reply = stripForClient(body.reply || "");
    remember([...history, { role: "assistant", content: reply }]);
    if (body.manual) setManualOffer(true);
    const labels = (body.sequences ?? []).flatMap((item) => item.steps.filter((step) => step.trim()));
    if (labels.length) setSteps(labels);
    if (body.handoff) onSaved();
  }

  async function ask(history: ChatMessage[]) {
    setBusy(true);
    setBuilding(false);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      const response = await fetch("/api/scout", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ messages: history, clientId, actAsSession, sessionId: scoutSessionId(userId, clientId) }),
      });
      if (response.status === 401 || response.status === 429 || response.status === 503 || !response.ok) {
        const body = await response.json().catch(() => ({})) as { error?: string; manual?: boolean };
        remember([...history, { role: "assistant", content: stripForClient(body.error || "Scout could not reply just now.") }]);
        if (body.manual || response.status === 503 || response.status === 429) setManualOffer(true);
        return;
      }
      const started = await response.json() as { jobId?: string };
      if (!started.jobId) {
        remember([...history, { role: "assistant", content: "Scout could not reply just now. You can fill in the form instead." }]);
        setManualOffer(true);
        return;
      }
      const sessionHeader: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
      for (let attempt = 0; attempt < 120; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const jobResponse = await fetch(`/api/scout/jobs/${started.jobId}`, { headers: sessionHeader });
        if (jobResponse.status === 401 || jobResponse.status === 404) {
          setBuilding(false);
          remember([...history, { role: "assistant", content: "Scout could not reply just now. You can fill in the form instead." }]);
          setManualOffer(true);
          return;
        }
        const job = await jobResponse.json() as { status?: string; phase?: string; reply?: string; error?: string; manual?: boolean; handoff?: boolean; sequences?: SavedSequence[] };
        if (job.phase === "building" && job.status === "running") {
          setBuilding(true);
          continue;
        }
        if (job.reply && job.status === "running") {
          setBuilding(false);
          setMessages([...history, { role: "assistant", content: stripForClient(job.reply) }]);
        }
        if (job.status === "done" || job.status === "error") {
          setBuilding(false);
          if (job.error && !job.reply) {
            remember([...history, { role: "assistant", content: stripForClient(job.error) }]);
            if (job.manual) setManualOffer(true);
            return;
          }
          applyReply(history, { reply: job.reply, manual: job.manual, handoff: job.handoff, sequences: job.sequences });
          return;
        }
      }
      setBuilding(false);
      remember([...history, { role: "assistant", content: "Scout could not reply just now. You can fill in the form instead." }]);
      setManualOffer(true);
    } catch {
      setBuilding(false);
      remember([...history, { role: "assistant", content: "Scout could not reply just now. You can fill in the form instead." }]);
      setManualOffer(true);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const stored = readStored(userId, clientId);
    if (stored.length) {
      setMessages(stored);
      return;
    }
    void ask([]);
    // The opening turn runs once per open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, userId]);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [messages, busy]);

  function send(event: React.FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || busy) return;
    const next = [...messages, { role: "user" as const, content: text.slice(0, 4000) }];
    setDraft("");
    remember(next);
    void ask(next);
  }

  return (
    <aside className="fixed inset-y-0 right-0 z-40 flex w-full max-w-md flex-col border-l border-line bg-paper shadow-xl" aria-label="Scout">
      <div className="flex items-start justify-between gap-3 p-4">
        <div>
          <h2 className="font-serif text-2xl">Talk to Scout</h2>
          <p className="text-sm text-muted">Scout drafts the sequence with you. A person checks it before it goes live.</p>
        </div>
        <Button type="button" variant="ghost" onClick={onClose}>Close</Button>
      </div>
      <div ref={scroller} className="flex flex-1 flex-col gap-3 overflow-y-auto px-4" aria-live="polite">
        {messages.map((item, index) => (
          <p
            key={`${item.role}-${index}`}
            className={item.role === "user" ? "ml-8 whitespace-pre-wrap rounded-xl bg-moss px-3 py-2 text-sm text-pine" : "mr-6 whitespace-pre-wrap text-sm"}
          >
            {item.content}
          </p>
        ))}
        {steps.length ? (
          <ul className="grid gap-1 text-sm">
            {steps.map((step) => <li key={step}>{step}</li>)}
          </ul>
        ) : null}
        {building ? <ScoutBuild /> : null}
        {busy && !building ? <p className="text-sm text-muted">Scout is thinking…</p> : null}
        {manualOffer ? (
          <Button type="button" variant="secondary" onClick={onManual}>Prefer to fill in a form?</Button>
        ) : null}
      </div>
      <form onSubmit={send} className="grid gap-2 p-4">
        <label className="grid gap-1 text-sm">
          Message
          <textarea
            className="textarea min-h-20"
            value={draft}
            maxLength={4000}
            disabled={busy}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
          />
        </label>
        <div className="flex items-center justify-between gap-3">
          <button type="button" className="text-sm text-muted underline" onClick={onManual}>Prefer to fill in a form?</button>
          <Button type="submit" disabled={busy || !draft.trim()}>{busy ? "Sending…" : "Send"}</Button>
        </div>
      </form>
    </aside>
  );
}
