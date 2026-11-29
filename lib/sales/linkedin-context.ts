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
};

export type LinkedInContext = {
  headline: string | null;
  about: string | null;
  roleLine: string | null;
  seniority: string | null;
  previous: LinkedInRole[];
  skills: string[];
  education: LinkedInEducation[];
  posts: LinkedInPost[];
  source: string | null;
  fetchedAt: string | null;
  stale: boolean;
};

function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed || null;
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

/** Missing linkedin_context, or a card with nothing to show, stays hidden. Reaction counts are ignored. */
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
    const parsed = { date: text(post.date), summary: text(post.summary), url: text(post.url) };
    return parsed.summary || parsed.url ? [parsed] : [];
  });
  const sources = record(row.sources);
  const fetched = record(row.fetched_at);
  const context: LinkedInContext = {
    headline,
    about,
    roleLine,
    seniority: text(row.seniority),
    previous,
    skills,
    education,
    posts,
    source: text(sources?.profile),
    fetchedAt: text(fetched?.profile),
    stale: row.stale === true,
  };
  const visible = headline || roleLine || about || previous.length || skills.length || education.length || posts.length;
  return visible ? context : null;
}
