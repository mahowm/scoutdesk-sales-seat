"use client";

import { useCallback, useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ScoutChat } from "@/components/sequences/scout-chat";
import { ScoutMarkdown } from "@/components/sequences/scout-markdown";
import { Button, Notice } from "@/components/ui";
import { SequenceError, scoutPipelineThread, startSequenceEdit } from "@/lib/sequences/api";
import {
  editingLines,
  liveChatPlan,
  parsePipelineThread,
  startEditOutcome,
  TEAM_CHAT_LINE,
  threadErrorCopy,
  threadSections,
  continueBlockedLine,
  mergeThread,
  type PipelineThreadView,
  type ThreadEditor,
} from "@/lib/sequences/thread";

export function PipelineThread({
  supabase,
  sequenceId,
  actAsSession,
  staff = false,
  userId = "",
  clientId = "",
  phone,
}: {
  supabase: SupabaseClient;
  sequenceId: string;
  actAsSession: string | null;
  staff?: boolean;
  userId?: string;
  clientId?: string;
  phone?: string | null;
}) {
  const [thread, setThread] = useState<PipelineThreadView | null>(null);
  const [editors, setEditors] = useState<ThreadEditor[]>([]);
  const [problem, setProblem] = useState<{ kind: "missing" | "signin" | "other"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [live, setLive] = useState<{
    sessionId: string;
    continuation: { line: string; chips: string[] } | null;
    edit: { sequenceId: string; version: number | null; versionId: string | null; decisionNote: string | null };
  } | null>(null);

  const load = useCallback(() => {
    if (!sequenceId) return;
    void scoutPipelineThread(supabase, actAsSession, { sequenceId }, staff)
      .then((result) => {
        const parsed = parsePipelineThread(result);
        setThread(parsed);
        setEditors(parsed.editing_now);
        setProblem(null);
      })
      .catch((err: unknown) => {
        const code = err instanceof SequenceError ? err.code : null;
        setProblem(threadErrorCopy(code));
      });
  }, [actAsSession, sequenceId, staff, supabase]);

  useEffect(() => {
    load();
  }, [load]);

  async function loadEarlier() {
    if (!thread?.has_more || thread.next_before == null || loadingEarlier) return;
    setLoadingEarlier(true);
    try {
      const result = await scoutPipelineThread(supabase, actAsSession, { sequenceId, before: thread.next_before }, staff);
      setThread((current) => current ? mergeThread(current, parsePipelineThread(result)) : parsePipelineThread(result));
    } catch (err: unknown) {
      const code = err instanceof SequenceError ? err.code : null;
      setProblem(threadErrorCopy(code));
    } finally {
      setLoadingEarlier(false);
    }
  }

  async function continueEditing() {
    if (!thread?.continue.can_continue || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const result = await startSequenceEdit(supabase, actAsSession, sequenceId);
      const outcome = startEditOutcome({ data: result });
      if (!outcome.ok) {
        setProblem({ kind: "other", text: outcome.line });
        return;
      }
      if (outcome.editors.length) setEditors(outcome.editors);
      const plan = liveChatPlan(outcome, thread.sessions);
      setLive({
        ...plan,
        edit: {
          sequenceId,
          version: outcome.version,
          versionId: outcome.versionId,
          decisionNote: outcome.openChange?.decision_note ?? null,
        },
      });
    } catch (err: unknown) {
      const code = err instanceof SequenceError ? err.code : null;
      const message = err instanceof Error ? err.message : "";
      const outcome = startEditOutcome({ data: null, errorCode: code, errorMessage: message });
      setProblem({ kind: "other", text: outcome.ok ? continueBlockedLine(null) : outcome.line });
    } finally {
      setBusy(false);
    }
  }

  if (problem?.kind === "missing") return <Notice tone="danger">{problem.text}</Notice>;
  if (!thread && problem) return <Notice tone="danger">{problem.text}</Notice>;
  if (!thread) return <p className="text-sm text-muted">Loading the chat…</p>;

  const shown = live
    ? {
      ...thread,
      sessions: thread.sessions.filter((session) => session.scout_session_id !== live.sessionId),
      messages: thread.messages.filter((message) => message.scout_session_id !== live.sessionId),
    }
    : thread;
  const sections = threadSections(shown);
  const banner = editingLines(editors);

  return (
    <section className="grid gap-3" aria-label="Scout chats">
      <h2 className="font-serif text-2xl">Scout chats</h2>
      {problem ? <Notice tone="danger">{problem.text}</Notice> : null}
      {banner.map((line) => <Notice key={line} tone="warn">{line}</Notice>)}
      {thread.has_more ? (
        <button type="button" className="justify-self-start text-sm text-muted underline" onClick={() => void loadEarlier()} disabled={loadingEarlier}>
          {loadingEarlier ? "Loading earlier…" : "Load earlier"}
        </button>
      ) : null}
      {sections.length === 0 ? <p className="text-sm text-muted">No chats on this lead pipeline yet.</p> : null}
      {sections.map((section) => (
        <article key={section.id} className="grid gap-2">
          <h3 className="text-sm font-semibold">{section.divider}</h3>
          {section.chip ? <p className="text-xs text-muted">{section.chip}</p> : null}
          {section.note ? <p className="text-sm">{section.note}</p> : null}
          {section.hidden ? <p className="text-sm text-muted">{TEAM_CHAT_LINE}</p> : null}
          {section.messages.map((message) => (
            message.role === "assistant" ? (
              <div key={message.id} className="text-sm">
                <ScoutMarkdown text={message.text} />
              </div>
            ) : (
              <p key={message.id} className="ml-8 whitespace-pre-wrap rounded-xl bg-moss px-3 py-2 text-sm text-pine">
                {message.text}
              </p>
            )
          ))}
        </article>
      ))}
      {staff ? null : (
        <div className="grid justify-items-start gap-2">
          <Button type="button" disabled={busy || !thread.continue.can_continue} onClick={() => void continueEditing()}>
            Continue improving
          </Button>
          {!thread.continue.can_continue ? <p className="text-sm text-muted">{continueBlockedLine(thread.continue.blocked_reason)}</p> : null}
        </div>
      )}
      {live && clientId ? (
        <ScoutChat
          key={live.sessionId}
          supabase={supabase}
          userId={userId}
          clientId={clientId}
          actAsSession={actAsSession}
          phone={phone}
          resumeSessionId={live.sessionId}
          continuation={live.continuation}
          editDraft={live.edit}
          onClose={() => setLive(null)}
          onManual={() => setLive(null)}
          onSaved={() => load()}
        />
      ) : null}
    </section>
  );
}
