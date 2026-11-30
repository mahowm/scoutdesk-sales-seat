const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export type LinkedInRole = {
  company: string | null;
  title: string | null;
  from: string | null;
  to: string | null;
};

export type LinkedInEducation = {
  school: string | null;
  degree: string | null;
  to: string | null;
};

export type LinkedInPost = {
  date: string | null;
  summary: string | null;
  url: string | null;
  reactions: number | null;
  comments: number | null;
  repost: boolean;
};

export type PostsStatus = "queued" | "ready" | "none" | "error";

export type LinkedInContext = {
  headline: string | null;
  about: string | null;
  currentTitle: string | null;
  currentCompany: string | null;
  since: string | null;
  roleLine: string | null;
  seniority: string | null;
  previous: LinkedInRole[];
  skills: string[];
  education: LinkedInEducation[];
  posts: LinkedInPost[];
  postsStatus: PostsStatus | null;
  source: string | null;
  postsSource: string | null;
  fetchedAt: string | null;
  postsFetchedAt: string | null;
  stale: boolean;
};

function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed || null;
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function monthYear(value: string | null): string | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})/.exec(value);
  if (!match) return value;
  const month = MONTHS[Number(match[2]) - 1];
  return month ? `${month} ${match[1]}` : value;
}

function record(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function parseDay(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return null;
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}

export function ageInDays(date: string, now = new Date()): number | null {
  const parsed = parseDay(date);
  if (!parsed) return null;
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.floor((today - parsed.getTime()) / 86400000);
}

/** Whole months, using 30-day months so "4 months ago" stays stable. */
export function relativeAge(date: string, now = new Date()): string | null {
  const days = ageInDays(date, now);
  if (days == null || days < 0) return null;
  if (days === 0) return "today";
  if (days === 1) return "1 day ago";
  if (days < 30) return `${days} days ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return months === 1 ? "1 month ago" : `${months} months ago`;
  const years = Math.floor(months / 12);
  return years === 1 ? "1 year ago" : `${years} years ago`;
}

export function postIsUnderSixMonths(date: string, now = new Date()): boolean {
  const days = ageInDays(date, now);
  return days != null && days >= 0 && days < 183;
}

function postsStatus(value: unknown): PostsStatus | null {
  if (value === "queued" || value === "ready" || value === "none" || value === "error") return value;
  return null;
}

/** Missing linkedin_context stays hidden. Missing keys are treated as absent. */
export function readLinkedInContext(value: unknown): LinkedInContext | null {
  const row = record(value);
  if (!row) return null;
  const headline = text(row.headline);
  const about = text(row.about_summary);
  const currentTitle = text(row.current_title);
  const currentCompany = text(row.current_company);
  const since = monthYear(text(row.current_title_since));
  const role = [currentTitle, currentCompany].filter(Boolean).join(" at ");
  const roleLine = role && since ? `${role} · since ${since}` : role || (since ? `Since ${since}` : null);
  const previous = (Array.isArray(row.previous_roles) ? row.previous_roles : []).slice(0, 5).flatMap((item) => {
    const roleRow = record(item);
    if (!roleRow) return [];
    const parsed = {
      company: text(roleRow.company),
      title: text(roleRow.title),
      from: monthYear(text(roleRow.from)),
      to: monthYear(text(roleRow.to)),
    };
    return parsed.company || parsed.title ? [parsed] : [];
  });
  const skills = (Array.isArray(row.skills) ? row.skills : []).map(text).filter((item): item is string => Boolean(item)).slice(0, 10);
  const education = (Array.isArray(row.education) ? row.education : []).slice(0, 3).flatMap((item) => {
    const schoolRow = record(item);
    if (!schoolRow) return [];
    const parsed = { school: text(schoolRow.school), degree: text(schoolRow.degree), to: monthYear(text(schoolRow.to)) };
    return parsed.school ? [parsed] : [];
  });
  const posts = (Array.isArray(row.recent_posts) ? row.recent_posts : []).flatMap((item) => {
    const post = record(item);
    if (!post) return [];
    const summary = text(post.summary);
    const url = text(post.url);
    if (!summary && !url) return [];
    return [{
      date: text(post.date),
      summary,
      url,
      reactions: count(post.reactions_count),
      comments: count(post.comments_count),
      repost: post.post_type === "repost_with_comment",
    }];
  }).slice(0, 3);
  const sources = record(row.sources);
  const fetched = record(row.fetched_at);
  const context: LinkedInContext = {
    headline,
    about,
    currentTitle,
    currentCompany,
    since,
    roleLine,
    seniority: text(row.seniority),
    previous,
    skills,
    education,
    posts,
    postsStatus: postsStatus(row.posts_status),
    source: text(sources?.profile),
    postsSource: text(sources?.posts),
    fetchedAt: text(fetched?.profile),
    postsFetchedAt: text(fetched?.posts),
    stale: row.stale === true,
  };
  const visible = headline || roleLine || about || previous.length || skills.length || education.length || posts.length || context.postsStatus;
  return visible ? context : null;
}

/** One line, only from fields that are present. A post is used only when it is under six months old. */
export function conversationHook(context: LinkedInContext, now = new Date()): string | null {
  const newest = context.posts[0];
  if (newest?.summary && newest.date && postIsUnderSixMonths(newest.date, now)) {
    const when = monthYear(newest.date) ?? newest.date;
    return `Posted about ${newest.summary} on ${when}`;
  }
  if (context.currentTitle && context.since) return `Joined as ${context.currentTitle} in ${context.since}`;
  const earlier = context.previous.find((role) => role.title && role.from);
  if (earlier?.title && earlier.from) return `Joined as ${earlier.title} in ${earlier.from}`;
  return null;
}
