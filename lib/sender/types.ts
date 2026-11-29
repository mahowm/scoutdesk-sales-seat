export type SenderId = "own_mailbox" | "warmed_mailbox" | "instantly";

export type OutboundDraft = {
  to: string | null;
  subject: string;
  body: string;
  publishedLeadId: string;
  personId: string | null;
};

export type SendResult =
  | {
      ok: true;
      mode: "mailto";
      href: string;
      copied: boolean;
      bodyInHref: boolean;
    }
  | {
      ok: false;
      mode: "mock";
      provider: SenderId;
      error: string;
    }
  | {
      ok: false;
      mode: "mailto";
      error: string;
    };

export interface MailSender {
  id: SenderId;
  label: string;
  description: string;
  /** Own mailbox is the live path. Later providers stay mocked. */
  kind: "own_mailbox" | "mock";
  prepare(draft: OutboundDraft): Promise<SendResult>;
}
