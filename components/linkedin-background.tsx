"use client";

import { safeHttpUrl } from "@/lib/compliance";
import { formatWhen } from "@/lib/format";
import { conversationHook, readLinkedInContext, relativeAge, type LinkedInContext } from "@/lib/sales/linkedin-context";

export function LinkedInBackground({ value, showStaff = false }: { value: unknown; showStaff?: boolean }) {
  const context = readLinkedInContext(value);
  if (!context) return null;
  const hook = conversationHook(context);
  const expandable = context.about || context.previous.length || context.skills.length || context.education.length;
  return (
    <div className="mt-3 grid gap-2 text-sm">
      {context.headline ? <p className="font-semibold">{context.headline}</p> : null}
      {context.roleLine ? <p>{context.roleLine}</p> : null}
      {context.seniority ? <p className="text-muted">{context.seniority}</p> : null}
      {hook ? <p className="text-ink-soft">{hook}</p> : null}
      {context.posts.length > 0 ? <RecentPosts posts={context.posts} /> : null}
      {showStaff && context.postsStatus ? <p className="text-xs text-muted">Posts {context.postsStatus}</p> : null}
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
          </div>
        </details>
      ) : null}
      <p className="text-xs text-muted">
        {context.stale ? "This LinkedIn background is stale. " : ""}
        {context.source ? `Profile source ${context.source}. ` : ""}
        {context.fetchedAt ? `Profile fetched ${formatWhen(context.fetchedAt)}. ` : ""}
        {context.postsSource ? `Posts source ${context.postsSource}. ` : ""}
        {context.postsFetchedAt ? `Posts fetched ${formatWhen(context.postsFetchedAt)}.` : ""}
      </p>
    </div>
  );
}

function RecentPosts({ posts }: { posts: LinkedInContext["posts"] }) {
  return (
    <div>
      <p className="text-xs uppercase tracking-wide text-muted">Recent activity</p>
      <ul className="mt-1 grid gap-2">
        {posts.map((post) => {
          const age = post.date ? relativeAge(post.date) : null;
          const href = safeHttpUrl(post.url);
          return (
            <li key={`${post.date}-${post.summary}`}>
              <p>
                {post.repost ? <span className="text-muted">Reposted with comment. </span> : null}
                {age ? <span title={post.date ?? undefined}>{age}</span> : null}
                {post.summary ? <span>{age ? " · " : ""}{post.summary}</span> : null}
              </p>
              <p className="text-xs text-muted">
                {typeof post.reactions === "number" ? <span className="mr-2">{post.reactions} reactions</span> : null}
                {typeof post.comments === "number" ? <span className="mr-2">{post.comments} comments</span> : null}
                {href ? (
                  <a className="text-copper underline-offset-2 hover:underline" href={href} target="_blank" rel="noreferrer">
                    Open link
                  </a>
                ) : null}
              </p>
            </li>
          );
        })}
      </ul>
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
