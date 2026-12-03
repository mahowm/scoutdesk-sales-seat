/** Example for the email sign-off box. Uses only the name, title and company already on the profile. */
export function emailSignOffExample(input: { name?: string | null; title?: string | null; company?: string | null }): string {
  const name = input.name?.trim() || "";
  const role = [input.title?.trim() || "", input.company?.trim() || ""].filter(Boolean).join(", ");
  return ["Best wishes,", name, role].filter(Boolean).join("\n");
}
