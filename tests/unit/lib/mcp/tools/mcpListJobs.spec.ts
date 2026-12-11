import { handleListJobs } from "@/lib/mcp/tools/listJobs";
import { listJobsForApi } from "@/lib/jobs/jobListApi";
import { checkMcpRateLimit } from "@/lib/mcp/rate-limit";

vi.mock("@/lib/jobs/jobListApi", () => ({ listJobsForApi: vi.fn() }));
vi.mock("@/lib/mcp/rate-limit", () => ({
  checkMcpRateLimit: vi.fn(() => ({ allowed: true, resetIn: 0 })),
}));

const job = { id: "job-1", title: "Engineer", company: "Acme" };

describe("handleListJobs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (checkMcpRateLimit as any).mockReturnValue({ allowed: true, resetIn: 0 });
  });

  it("returns the jobs as JSON with a paging hint", async () => {
    (listJobsForApi as any).mockResolvedValue({ total: 3, offset: 0, limit: 1, jobs: [job] });

    const result = await handleListJobs({ limit: 1 }, "user-1");
    const [header, body] = result.content[0].text.split("\n");

    expect(header).toBe("Jobs 1-1 of 3, newest first. Call again with offset 1 for more.");
    expect(JSON.parse(body)).toEqual([job]);
    expect(listJobsForApi).toHaveBeenCalledWith("user-1", { limit: 1 });
  });

  it("says so when nothing matches", async () => {
    (listJobsForApi as any).mockResolvedValue({ total: 0, offset: 0, limit: 50, jobs: [] });

    const result = await handleListJobs({}, "user-1");

    expect(result.content[0].text).toContain("No saved jobs match");
  });

  it("strips hidden characters from scraped text", async () => {
    (listJobsForApi as any).mockResolvedValue({
      total: 1,
      offset: 0,
      limit: 50,
      jobs: [{ ...job, title: "Eng‮ineer" }],
    });

    const result = await handleListJobs({}, "user-1");

    expect(result.content[0].text).not.toContain("‮");
  });

  it("refuses when rate limited", async () => {
    (checkMcpRateLimit as any).mockReturnValue({ allowed: false, resetIn: 5000 });

    const result = await handleListJobs({}, "user-1");

    expect(result.content[0].text).toContain("Rate limit exceeded");
    expect(listJobsForApi).not.toHaveBeenCalled();
  });
});
