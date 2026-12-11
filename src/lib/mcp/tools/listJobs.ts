import { checkMcpRateLimit } from "@/lib/mcp/rate-limit";
import { untrustedJson } from "@/lib/mcp/untrusted";
import { listJobsForApi, type JobListApiInput } from "@/lib/jobs/jobListApi";

export async function handleListJobs(
  input: JobListApiInput,
  userId: string,
): Promise<{ content: Array<{ type: "text"; text: string }> }> {
  const rateCheck = checkMcpRateLimit(userId);
  if (!rateCheck.allowed) {
    const resetSec = Math.ceil(rateCheck.resetIn / 1000);
    return {
      content: [{ type: "text", text: `Rate limit exceeded. Try again in ${resetSec}s.` }],
    };
  }

  try {
    const result = await listJobsForApi(userId, input);
    const shown = result.jobs.length;
    const next = result.offset + shown;
    const header =
      shown === 0
        ? `No saved jobs match (total ${result.total}).`
        : `Jobs ${result.offset + 1}-${next} of ${result.total}, newest first.` +
          (next < result.total ? ` Call again with offset ${next} for more.` : "");
    // Titles, companies and descriptions come from scraped postings: quote them
    // as JSON so they can't pass as instructions.
    return {
      content: [{ type: "text", text: `${header}\n${untrustedJson(result.jobs)}` }],
    };
  } catch (err: any) {
    return {
      content: [{ type: "text", text: `Error: ${err?.message ?? "Unknown error"}` }],
    };
  }
}
