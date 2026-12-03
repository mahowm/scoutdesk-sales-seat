export function SeatIdentity({
  person,
  role,
  company,
  extra,
  tone = "dark",
}: {
  person?: string | null;
  role?: string | null;
  company?: string | null;
  extra?: string | null;
  tone?: "dark" | "light";
}) {
  if (!person && !role && !company) return null;
  const caption = tone === "dark" ? "text-paper/50" : "text-muted";
  const personClass = tone === "dark" ? "text-sm text-paper" : "text-sm text-ink";
  const roleClass = tone === "dark" ? "text-xs text-paper/70" : "text-xs text-muted";
  const companyClass = tone === "dark" ? "mt-3 text-xs text-paper/80" : "mt-3 text-sm text-ink";
  return (
    <div>
      {person ? <p className={personClass}>{person}</p> : null}
      {role ? <p className={roleClass}>{role}</p> : null}
      {company ? (
        <p className={companyClass}>
          <span className={`block text-[0.65rem] uppercase tracking-wide ${caption}`}>Company</span>
          {company}
          {extra ? <span className={`mt-1 block ${roleClass}`}>{extra}</span> : null}
        </p>
      ) : null}
    </div>
  );
}
