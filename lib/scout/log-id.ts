import { createHash } from "node:crypto";

/** A short hash for logs. The job id itself stays out of the log line. */
export function hashJobId(jobId: string): string {
  const id = jobId.trim();
  if (!id) return "";
  return createHash("sha256").update(id).digest("hex").slice(0, 12);
}
