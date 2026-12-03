import type { ButtonHTMLAttributes, ReactNode } from "react";
import { BrandLogo } from "@/components/brand-logo";

export function cx(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ");
}

export function Button({
  variant = "primary",
  className,
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
}) {
  return (
    <button type={type} className={cx("btn", `btn-${variant}`, className)} {...props} />
  );
}

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string | null;
  children: ReactNode;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint ? <small className="text-sm text-muted">{hint}</small> : null}
      {error ? <small className="text-sm text-danger">{error}</small> : null}
    </label>
  );
}

export function Notice({
  tone = "info",
  children,
}: {
  tone?: "info" | "warn" | "danger" | "good";
  children: ReactNode;
}) {
  const toneClass = {
    info: "bg-sky text-ink",
    warn: "bg-warn-bg text-warn",
    danger: "bg-danger-bg text-danger",
    good: "bg-moss text-pine",
  }[tone];
  return <div className={cx("rounded-xl px-3 py-2 text-sm", toneClass)}>{children}</div>;
}

export function EmptyState({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <div className="card px-5 py-8">
      <h2 className="font-serif text-2xl">{title}</h2>
      <p className="mt-2 max-w-xl text-muted">{body}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

/** Bars for the page slot, once the seat frame is already on screen. */
export function QuietContent() {
  return (
    <div aria-busy="true" aria-label="Loading">
      <div className="h-8 w-40 rounded bg-line" />
      <div className="mt-6 h-28 rounded-xl bg-line/80" />
    </div>
  );
}

/** The seat frame, with the mark, while auth or a route is still resolving. */
export function QuietScreen() {
  return (
    <div className="min-h-screen bg-paper md:grid md:grid-cols-[15rem_1fr]" aria-busy="true" aria-label="Loading">
      <aside className="bg-rail px-4 py-4 md:min-h-screen">
        <BrandLogo tone="dark" />
      </aside>
      <div className="px-4 py-8 md:px-8">
        <div className="h-8 w-40 rounded bg-line" />
        <div className="mt-6 h-28 rounded-xl bg-line/80" />
      </div>
    </div>
  );
}

export function LoadingScreen({ label }: { label: string }) {
  return (
    <div className="grid min-h-screen place-items-center px-6">
      <div className="text-center">
        <BrandLogo tone="light" />
        <p className="mt-2 text-muted">{label}</p>
      </div>
    </div>
  );
}
