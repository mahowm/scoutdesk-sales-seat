import { profileWebsiteEnabled } from "@/lib/sales/profile-website";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json(
    { enabled: profileWebsiteEnabled() },
    { headers: { "cache-control": "no-store" } },
  );
}
