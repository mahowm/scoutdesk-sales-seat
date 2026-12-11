import { redirect } from "next/navigation";
import { actionsRedirectHref } from "@/lib/admin/staff-actions";

type Query = Record<string, string | string[] | undefined>;

/** Old staff task links, including the query string. */
export default async function AdminActionsRedirect({ searchParams }: { searchParams: Promise<Query> }) {
  const params = await searchParams;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === "string") query.append(key, value);
    else if (Array.isArray(value)) for (const item of value) query.append(key, item);
  }
  redirect(actionsRedirectHref(query.toString()));
}
