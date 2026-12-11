import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { resolveMcpToken } from "@/lib/mcp/auth";
import { checkMcpRateLimit } from "@/lib/mcp/rate-limit";
import { JobListApiSchema, listJobsForApi } from "@/lib/jobs/jobListApi";
import { log } from "@/lib/telemetry";

// GET /api/jobs — the saved job list as JSON, for scripts and agents.
// Authenticate with an access token from Settings (Authorization: Bearer ...),
// or with a signed-in browser session.

const BOOLEAN_PARAMS = new Set(["includeDismissed", "includeDescription"]);
const NUMBER_PARAMS = new Set(["minScore", "limit", "offset"]);
const KNOWN_PARAMS = new Set([
  "status",
  "search",
  "minScore",
  "since",
  "includeDismissed",
  "includeDescription",
  "limit",
  "offset",
]);

function parseQuery(url: URL): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, raw] of url.searchParams) {
    if (!KNOWN_PARAMS.has(key) || raw === "") continue;
    if (BOOLEAN_PARAMS.has(key)) out[key] = raw === "true" || raw === "1";
    else if (NUMBER_PARAMS.has(key)) out[key] = Number(raw);
    else out[key] = raw;
  }
  return out;
}

async function resolveTokenUser(
  req: Request,
): Promise<{ userId: string } | { status: 401 | 403; error: string }> {
  const token = await resolveMcpToken(req);
  if (!token.ok) return { status: token.status, error: token.error };
  if (!token.scopes.includes("jobs:write")) {
    return { status: 403, error: "This token can't read jobs. Create one with full access." };
  }
  return { userId: token.userId };
}

export const GET = async (req: Request) => {
  let userId: string;
  if (req.headers.get("authorization")?.startsWith("Bearer ")) {
    const who = await resolveTokenUser(req);
    if ("error" in who) {
      return NextResponse.json({ error: who.error }, { status: who.status });
    }
    userId = who.userId;
  } else {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    userId = session.user.id;
  }

  const rate = checkMcpRateLimit(userId);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded" },
      { status: 429, headers: { "Retry-After": String(Math.ceil(rate.resetIn / 1000)) } },
    );
  }

  const parsed = JobListApiSchema.safeParse(parseQuery(new URL(req.url)));
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    return NextResponse.json({ error: `Invalid query: ${issues}` }, { status: 400 });
  }

  try {
    const result = await listJobsForApi(userId, parsed.data);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    log.error("Error listing jobs via API", { error: String(error) });
    return NextResponse.json({ error: "Failed to list jobs" }, { status: 500 });
  }
};
