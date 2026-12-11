import { z } from "zod";
import prisma from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import { hideUnanalyzedScore } from "@/actions/job/shared";

// Read-only view of the job list for agents and scripts: the MCP list_jobs
// tool and GET /api/jobs both answer from here, so they never disagree.

export const JOB_LIST_API_MAX_LIMIT = 200;
export const JOB_LIST_API_DEFAULT_LIMIT = 50;

export const JobListApiInputShape = {
  status: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      'Only jobs with this status value, e.g. "draft", "applied", "interview", "offer", "rejected".',
    ),
  search: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .optional()
    .describe("Case-insensitive text matched against title, company, location, source and description."),
  minScore: z
    .number()
    .int()
    .min(0)
    .max(100)
    .optional()
    .describe("Only jobs whose AI match score is at least this (0-100). Unscored jobs are left out."),
  since: z
    .string()
    .datetime({ offset: true })
    .or(z.string().date())
    .optional()
    .describe("Only jobs added on or after this date (YYYY-MM-DD or ISO 8601)."),
  includeDismissed: z
    .boolean()
    .optional()
    .describe("Also return discovered jobs you dismissed. Default false, like the Jobs page."),
  includeDescription: z
    .boolean()
    .optional()
    .describe("Return each job's full description. Default false to keep replies small."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(JOB_LIST_API_MAX_LIMIT)
    .optional()
    .describe(`How many jobs to return, newest first (default ${JOB_LIST_API_DEFAULT_LIMIT}, max ${JOB_LIST_API_MAX_LIMIT}).`),
  offset: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe("How many jobs to skip, for paging through a long list."),
};

export const JobListApiSchema = z.object(JobListApiInputShape);
export type JobListApiInput = z.infer<typeof JobListApiSchema>;

export type JobListApiItem = {
  id: string;
  title: string | null;
  company: string | null;
  location: string | null;
  status: string | null;
  source: string | null;
  jobUrl: string | null;
  jobType: string;
  workplaceType: string | null;
  salaryRange: string | null;
  matchScore: number | null;
  bestResumeScore: number | null;
  bestResumeTitle: string | null;
  applied: boolean;
  appliedDate: string | null;
  dueDate: string | null;
  createdAt: string;
  discoveryStatus: string | null;
  tags: string[];
  description?: string;
};

export type JobListApiResult = {
  total: number;
  offset: number;
  limit: number;
  jobs: JobListApiItem[];
};

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export function buildJobListApiWhere(
  userId: string,
  input: JobListApiInput,
): Prisma.JobWhereInput & { AND: Prisma.JobWhereInput[] } {
  const and: Prisma.JobWhereInput[] = [{ userId }];

  if (!input.includeDismissed) {
    and.push({
      OR: [{ discoveryStatus: null }, { discoveryStatus: { not: "dismissed" } }],
    });
  }
  if (input.status) {
    and.push({ Status: { value: input.status.toLowerCase() } });
  }
  if (input.minScore != null) {
    and.push({ matchScore: { gte: input.minScore } });
  }
  if (input.since) {
    and.push({ createdAt: { gte: new Date(input.since) } });
  }
  if (input.search) {
    const contains = { contains: input.search, mode: "insensitive" as const };
    and.push({
      OR: [
        { JobTitle: { label: contains } },
        { Company: { label: contains } },
        { Location: { label: contains } },
        { JobSource: { label: contains } },
        { description: contains },
      ],
    });
  }
  return { AND: and };
}

export async function listJobsForApi(
  userId: string,
  input: JobListApiInput,
): Promise<JobListApiResult> {
  const limit = input.limit ?? JOB_LIST_API_DEFAULT_LIMIT;
  const offset = input.offset ?? 0;
  const where = buildJobListApiWhere(userId, input);

  const [total, rows] = await Promise.all([
    prisma.job.count({ where }),
    prisma.job.findMany({
      where,
      skip: offset,
      take: limit,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        jobUrl: true,
        jobType: true,
        workplaceType: true,
        salaryRange: true,
        matchScore: true,
        matchData: true,
        bestResumeScore: true,
        bestResumeTitle: true,
        applied: true,
        appliedDate: true,
        dueDate: true,
        createdAt: true,
        discoveryStatus: true,
        description: input.includeDescription === true,
        JobTitle: { select: { label: true } },
        Company: { select: { label: true } },
        Location: { select: { label: true } },
        Status: { select: { value: true } },
        JobSource: { select: { label: true } },
        tags: { select: { label: true }, orderBy: { label: "asc" } },
      },
    }),
  ]);

  const jobs = rows.map((row: any) => {
    // An unanalysed keyword pre-rank is not an AI score; hide it like the UI.
    const job: any = hideUnanalyzedScore(row);
    const item: JobListApiItem = {
      id: job.id,
      title: job.JobTitle?.label ?? null,
      company: job.Company?.label ?? null,
      location: job.Location?.label ?? null,
      status: job.Status?.value ?? null,
      source: job.JobSource?.label ?? null,
      jobUrl: job.jobUrl ?? null,
      jobType: job.jobType,
      workplaceType: job.workplaceType ?? null,
      salaryRange: job.salaryRange ?? null,
      matchScore: job.matchScore ?? null,
      bestResumeScore: job.bestResumeScore ?? null,
      bestResumeTitle: job.bestResumeTitle ?? null,
      applied: Boolean(job.applied),
      appliedDate: iso(job.appliedDate),
      dueDate: iso(job.dueDate),
      createdAt: iso(job.createdAt)!,
      discoveryStatus: job.discoveryStatus ?? null,
      tags: (job.tags ?? []).map((t: { label: string }) => t.label),
    };
    if (input.includeDescription) item.description = job.description ?? "";
    return item;
  });

  return { total, offset, limit, jobs };
}
