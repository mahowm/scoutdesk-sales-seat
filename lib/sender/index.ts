import { buildMailto } from "@/lib/sender/mailto";
import type { MailSender, OutboundDraft, SendResult, SenderId } from "@/lib/sender/types";

async function copyText(value: string): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) return false;
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    return false;
  }
}

export function createOwnMailboxSender(): MailSender {
  return {
    id: "own_mailbox",
    label: "Own mailbox",
    description: "Copies the message and opens it in your own mail app. You send it yourself.",
    kind: "own_mailbox",
    async prepare(draft: OutboundDraft): Promise<SendResult> {
      const copied = await copyText(draft.body);
      if (!draft.to) {
        if (!copied) {
          return {
            ok: false,
            mode: "mailto",
            error: "The address is hidden, and the message was not copied. Select the text and copy it yourself.",
          };
        }
        return { ok: true, mode: "mailto", href: "", copied: true, bodyInHref: false };
      }
      const mailto = buildMailto(draft.to, draft.subject || "Hello", draft.body);
      return { ok: true, mode: "mailto", href: mailto.href, copied, bodyInHref: mailto.bodyInHref };
    },
  };
}

function mockSender(id: Exclude<SenderId, "own_mailbox">, label: string): MailSender {
  return {
    id,
    label,
    description: "Mock adapter. Nothing is connected and nothing is sent.",
    kind: "mock",
    async prepare(): Promise<SendResult> {
      return {
        ok: false,
        mode: "mock",
        provider: id,
        error: `${label} is a mock. Nothing was sent. Use your own mailbox.`,
      };
    },
  };
}

export function listSenders(): MailSender[] {
  return [
    createOwnMailboxSender(),
    mockSender("warmed_mailbox", "Warmed mailbox"),
    mockSender("instantly", "Instantly"),
  ];
}

export function senderById(id: SenderId): MailSender {
  return listSenders().find((sender) => sender.id === id) ?? createOwnMailboxSender();
}
