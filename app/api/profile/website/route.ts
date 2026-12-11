import { withErrorReport } from "@/lib/errors/with-report";
import { profileWebsiteEnabled } from "@/lib/sales/profile-website";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function getHandler() {
  return Response.json(
    { enabled: profileWebsiteEnabled() },
    { headers: { "cache-control": "no-store" } },
  );
}

export const GET = withErrorReport("profile_website", getHandler);
