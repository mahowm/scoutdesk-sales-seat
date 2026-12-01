import { scoutHistoryEnabled } from "@/lib/scout/history";

export const runtime = "nodejs";

/** Tells the panel whether to use the sales chat RPCs. Off until the engine has migration 0076. */
export function GET() {
  return Response.json({ enabled: scoutHistoryEnabled() });
}
