/** Example for the email signature box. Uses only the name, title and company already on the profile. */
export function emailSignatureExample(input: { name?: string | null; title?: string | null; company?: string | null }): string {
  const name = input.name?.trim() || "";
  const role = [input.title?.trim() || "", input.company?.trim() || ""].filter(Boolean).join(", ");
  return ["Best wishes,", name, role].filter(Boolean).join("\n");
}

/** The stored key stays sign_off. People see it as an email signature. */
export function profileExtraLabel(key: string): string {
  const raw = key.trim().toLowerCase();
  if (raw === "sign_off" || raw === "sign off" || raw === "sign-off") return "email signature";
  return key.replaceAll("_", " ");
}
