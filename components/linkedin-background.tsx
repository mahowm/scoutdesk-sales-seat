"use client";

import { readLinkedInContext } from "@/lib/sales/linkedin-context";
import { formatWhen } from "@/lib/format";

export function LinkedInBackground({ value }: { value: unknown }) {
  const context = readLinkedInContext(value);
  if (!context) return null;
  const expandable = context.about || context.previous.length || context.skills.length || context.education.length || context.posts.length;
  return (
    <div className="mt-3 grid gap-2 text-sm">
      {context.headline ? <p className="font-semibold">{context.headline}</p> : null}
      {context.roleLine ? <p>{context.roleLine}</p> : null}
      {context.seniority ? <p className="text-muted">{context.seniority}</p> : null}
      {expandable ? (
        <details>
          <summary className="cursor-pointer font-semibold">LinkedIn background</summary>
          <div className="mt-2 grid gap-3">
            {context.about ? <p className="text-ink-soft">{context.about}</p> : null}
            {context.previous.length > 0 ? (
              <div>
                <p className="text-xs uppercase tracking-wide text-muted">Previous roles</p>
                <ul className="mt-1 grid gap-1">
                  {context.previous.map((role, index) => (
                    <li key={`${role.company}-${role.title}-${index}`}>
                      {[role.title, role.company].filter(Boolean).join(" at ")}
                      {role.from || role.to ? <span className="text-muted"> · {[role.from, role.to || "now"].filter(Boolean).join(" – ")}</span> : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {context.skills.length > 0 ? (
              <ul className="flex flex-wrap gap-1">
                {context.skills.map((skill) => (
                  <li key={skill} className="rounded-full bg-paper px-2 py-1 text-xs">{skill}</li>
                ))}
              </ul>
            ) : null}
            {context.education.length > 0 ? (
              <ul className="grid gap-1">
                {context.education.map((item) => (
                  <li key={`${item.school}-${item.degree}`}>
                    {[item.school, item.degree].filter(Boolean).join(" · ")}
                    {item.to ? <span className="text-muted"> · {item.to}</span> : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {context.posts.length > 0 ? (
              <ul className="grid gap-2">
                {context.posts.map((post) => (
                  <li key={`${post.date}-${post.summary}`}>
                    {post.url ? (
                      <a className="text-copper underline-offset-2 hover:underline" href={post.url} target="_blank" rel="noreferrer">
                        {post.summary || "Post"}
                      </a>
                    ) : (
                      post.summary
                    )}
                    {post.date ? <span className="text-muted"> · {post.date}</span> : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </details>
      ) : null}
      <p className="text-xs text-muted">
        {context.stale ? "This LinkedIn background is stale. " : ""}
        {context.source ? `Source ${context.source}. ` : ""}
        {context.fetchedAt ? `Fetched ${formatWhen(context.fetchedAt)}.` : ""}
      </p>
    </div>
  );
}

export function CareerMark({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <span title="Career history" aria-label="Career history" className="inline-flex text-muted">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
        <rect x="3" y="6" width="10" height="7" rx="1" />
        <path d="M6 6V4.5A1.5 1.5 0 0 1 7.5 3h1A1.5 1.5 0 0 1 10 4.5V6" />
      </svg>
    </span>
  );
}
