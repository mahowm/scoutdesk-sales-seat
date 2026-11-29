/** mailto URLs get unreliable past roughly two thousand characters. */
const MAILTO_LIMIT = 1800;

export function buildMailto(
  to: string,
  subject: string,
  body: string,
): { href: string; bodyInHref: boolean } {
  const address = encodeURIComponent(to);
  const subjectPart = encodeURIComponent(subject);
  const bodyPart = encodeURIComponent(body);
  const full = `mailto:${address}?subject=${subjectPart}&body=${bodyPart}`;
  if (full.length <= MAILTO_LIMIT) return { href: full, bodyInHref: true };
  return { href: `mailto:${address}?subject=${subjectPart}`, bodyInHref: false };
}
