import { PrismaClient } from "@/generated/prisma/client";
import {
  JobListApiSchema,
  buildJobListApiWhere,
  listJobsForApi,
} from "@/lib/jobs/jobListApi";

const prisma = new PrismaClient({} as never);

vi.mock("@/generated/prisma/client", () => {
  const mPrismaClient = { job: { findMany: vi.fn(), count: vi.fn() } };
  return { PrismaClient: vi.fn(function () { return mPrismaClient; }) };
});

const row = (overrides: Record<string, unknown> = {}) => ({
  id: "job-1",
  jobUrl: "https://example.com/jobs/1",
  jobType: "FT",
  workplaceType: "remote",
  salaryRange: null,
  matchScore: 82,
  matchData: JSON.stringify({ analyzed: true }),
  bestResumeScore: 85,
  bestResumeTitle: "Backend CV",
  applied: false,
  appliedDate: null,
  dueDate: null,
  createdAt: new Date("2026-12-01T10:00:00Z"),
  discoveryStatus: null,
  JobTitle: { label: "Engineer" },
  Company: { label: "Acme" },
  Location: { label: "Berlin" },
  Status: { value: "draft" },
  JobSource: { label: "Arbeitnow" },
  tags: [{ label: "React" }],
  ...overrides,
});

describe("listJobsForApi", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (prisma.job.count as any).mockResolvedValue(1);
    (prisma.job.findMany as any).mockResolvedValue([row()]);
  });

  it("returns flat job records with the total and paging", async () => {
    const result = await listJobsForApi("user-1", {});

    expect(result).toEqual({
      total: 1,
      offset: 0,
      limit: 50,
      jobs: [
        {
          id: "job-1",
          title: "Engineer",
          company: "Acme",
          location: "Berlin",
          status: "draft",
          source: "Arbeitnow",
          jobUrl: "https://example.com/jobs/1",
          jobType: "FT",
          workplaceType: "remote",
          salaryRange: null,
          matchScore: 82,
          bestResumeScore: 85,
          bestResumeTitle: "Backend CV",
          applied: false,
          appliedDate: null,
          dueDate: null,
          createdAt: "2026-12-01T10:00:00.000Z",
          discoveryStatus: null,
          tags: ["React"],
        },
      ],
    });
  });

  it("scopes the query to the user, newest first, and skips descriptions by default", async () => {
    await listJobsForApi("user-1", { limit: 10, offset: 20 });

    const args = (prisma.job.findMany as any).mock.calls[0][0];
    expect(args.where.AND[0]).toEqual({ userId: "user-1" });
    expect(args.skip).toBe(20);
    expect(args.take).toBe(10);
    expect(args.orderBy).toEqual([{ createdAt: "desc" }, { id: "desc" }]);
    expect(args.select.description).toBe(false);
  });

  it("includes the description only when asked", async () => {
    (prisma.job.findMany as any).mockResolvedValue([row({ description: "<p>Hi</p>" })]);

    const result = await listJobsForApi("user-1", { includeDescription: true });

    expect((prisma.job.findMany as any).mock.calls[0][0].select.description).toBe(true);
    expect(result.jobs[0].description).toBe("<p>Hi</p>");
  });

  it("hides a keyword pre-rank that was never analysed by AI", async () => {
    (prisma.job.findMany as any).mockResolvedValue([
      row({ matchScore: 40, matchData: JSON.stringify({ analyzed: false }) }),
    ]);

    const result = await listJobsForApi("user-1", {});

    expect(result.jobs[0].matchScore).toBeNull();
  });
});

describe("buildJobListApiWhere", () => {
  it("leaves out dismissed jobs unless asked", () => {
    expect(JSON.stringify(buildJobListApiWhere("u", {}))).toContain("dismissed");
    expect(
      JSON.stringify(buildJobListApiWhere("u", { includeDismissed: true })),
    ).not.toContain("dismissed");
  });

  it("applies status, score, date and text filters", () => {
    const where = buildJobListApiWhere("u", {
      status: "Applied",
      minScore: 70,
      since: "2026-12-01",
      search: "react",
    });
    expect(where.AND).toEqual(
      expect.arrayContaining([
        { Status: { value: "applied" } },
        { matchScore: { gte: 70 } },
        { createdAt: { gte: new Date("2026-12-01") } },
        expect.objectContaining({ OR: expect.any(Array) }),
      ]),
    );
  });
});

describe("JobListApiSchema", () => {
  it("rejects a limit above the maximum", () => {
    expect(JobListApiSchema.safeParse({ limit: 500 }).success).toBe(false);
  });

  it("accepts a plain date or a full timestamp for since", () => {
    expect(JobListApiSchema.safeParse({ since: "2026-12-01" }).success).toBe(true);
    expect(JobListApiSchema.safeParse({ since: "2026-12-01T08:00:00Z" }).success).toBe(true);
    expect(JobListApiSchema.safeParse({ since: "last week" }).success).toBe(false);
  });
});
