import { profileWebsiteEnabled } from "@/lib/sales/profile-website";

export const runtime = "nodejs";

export function GET() {
  return Response.json({ enabled: profileWebsiteEnabled() });
}
