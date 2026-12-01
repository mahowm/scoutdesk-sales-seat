import { executeScoutJob, netlifyBlobStore } from "../../lib/scout/jobs";

/**
 * Background function: up to 15 minutes. The filename suffix is what
 * Netlify uses. There is no [functions] timeout setting; that key is invalid.
 */
export default async (req: Request) => {
  const body = await req.json() as { jobId?: string; accessToken?: string; body?: unknown };
  if (!body.jobId || !body.accessToken) return new Response(null, { status: 202 });
  await executeScoutJob({
    jobId: body.jobId,
    accessToken: body.accessToken,
    body: body.body,
    store: netlifyBlobStore(),
  });
  return new Response(null, { status: 202 });
};
