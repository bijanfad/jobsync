import MarkdownIt from "markdown-it";
import prisma from "@/lib/db";
import { quoted } from "@/lib/mcp/untrusted";
import { APP_CONSTANTS } from "@/lib/constants";
import { choiceMessage, findTarget, inUserQueue } from "@/lib/jobs/agentTarget";
import { createJobRecord } from "@/lib/jobs/createJobRecord";
import { classifyDescriptionCompleteness } from "@/lib/jobs/descriptionCompleteness";
import { canonicalPostingUrl, resolveSourceLabel } from "@/lib/jobs/postingUrl";
import type { McpSaveJobInput } from "@/models/mcpSaveJob.schema";
import {
  resolveCompany,
  resolveJobSource,
  resolveJobStatus,
  resolveJobTitle,
  resolveJobType,
  resolveLocation,
  resolveTags,
  resolveWorkplaceType,
} from "./resolve";

const md = new MarkdownIt({ html: false, linkify: false, breaks: true });

export function saveJob(
  input: McpSaveJobInput,
  userId: string,
  tokenName: string,
): Promise<string> {
  return inUserQueue(userId, async () => {
    const found = await findTarget(input, userId, tokenName);
    if (found.kind === "choice") return choiceMessage(found.jobs);
    return found.kind === "none"
      ? create(input, userId, tokenName)
      : fillGaps(found.job.id, input, userId);
  });
}

const sourceOf = (input: McpSaveJobInput) =>
  resolveSourceLabel(input.source, input.jobUrl) ?? new URL(input.jobUrl).hostname.replace(/^www\./, "");

async function create(input: McpSaveJobInput, userId: string, tokenName: string) {
  // Synchronous checks first: a bad enum must not leave rows behind.
  const jobType = resolveJobType(input.jobType);
  const workplaceType = resolveWorkplaceType(input.workplaceType);
  const [company, title, location, source, tags, statusId] = await Promise.all([
    resolveCompany(input.company, userId),
    resolveJobTitle(input.jobTitle, userId),
    input.location ? resolveLocation(input.location, userId) : null,
    resolveJobSource(sourceOf(input), userId),
    resolveTags(input.tags ?? [], userId, APP_CONSTANTS.MAX_JOB_TAGS),
    resolveJobStatus("draft"),
  ]);
  const job = await createJobRecord({
    companyId: company.id,
    jobTitleId: title.id,
    locationId: location?.id ?? null,
    jobSourceId: source.id,
    statusId,
    description: md.render(input.jobDescription),
    descriptionCompleteness: classifyDescriptionCompleteness(input.jobDescription),
    jobType,
    workplaceType,
    salaryRange: input.salaryRange ?? null,
    dueDate: input.dueDate ?? null,
    jobUrl: canonicalPostingUrl(input.jobUrl),
    tagIds: tags.resolved.map((t) => t.id),
    userId,
    createdVia: tokenName,
  });
  const missing = [
    !input.location && "location",
    !input.workplaceType && "workplace type",
    !input.salaryRange && "salary",
    !input.jobType && "job type (assumed Full-time)",
  ].filter(Boolean);
  return (
    `Saved ${quoted(title.label)} at ${quoted(company.label)} as Draft, not applied. Source: ${quoted(source.label)} (id: ${job.id}).` +
    (missing.length ? ` Not given: ${missing.join(", ")}.` : "")
  );
}

// An already saved job only gains what it lacks.
async function fillGaps(jobId: string, input: McpSaveJobInput, userId: string) {
  const job = await prisma.job.findFirstOrThrow({
    where: { id: jobId, userId },
    include: { tags: { select: { id: true } }, JobTitle: true, Company: true, Status: true },
  });
  const done: string[] = [];
  const data: Record<string, unknown> = {};

  if (!job.jobUrl) {
    data.jobUrl = canonicalPostingUrl(input.jobUrl);
    done.push("URL");
  }
  if (!job.jobSourceId) {
    data.jobSourceId = (await resolveJobSource(sourceOf(input), userId)).id;
    done.push("source");
  }
  if (input.location && !job.locationId) {
    data.locationId = (await resolveLocation(input.location, userId)).id;
    done.push("location");
  }
  if (input.workplaceType && !job.workplaceType) {
    data.workplaceType = resolveWorkplaceType(input.workplaceType);
    done.push("workplace type");
  }
  if (input.salaryRange && !job.salaryRange) {
    data.salaryRange = input.salaryRange;
    done.push("salary");
  }
  if (input.dueDate && !job.dueDate) {
    data.dueDate = input.dueDate;
    done.push("deadline");
  }
  if (input.tags?.length && job.tags.length === 0) {
    const { resolved } = await resolveTags(input.tags, userId, APP_CONSTANTS.MAX_JOB_TAGS);
    data.tags = { connect: resolved.map(({ id }) => ({ id })) };
    done.push("skills");
  }
  // Only the "N/A" the agent tools themselves write, never the user's words.
  if (["", "n/a"].includes(job.description.replace(/<[^>]*>/g, "").trim().toLowerCase())) {
    data.description = md.render(input.jobDescription);
    data.descriptionCompleteness = classifyDescriptionCompleteness(input.jobDescription);
    done.push("description");
  }
  if (job.discoveryStatus === "new" || job.discoveryStatus === "dismissed") {
    data.discoveryStatus = "accepted";
    done.push("accepted from discovered jobs");
  }

  const name = `${quoted(job.JobTitle.label)} at ${quoted(job.Company.label)}, status ${job.Status.label} (id: ${job.id})`;
  if (done.length === 0) return `Already saved: ${name}. Nothing was missing.`;
  await prisma.job.update({ where: { id: jobId, userId }, data });
  return `Already saved: ${name}. Added what was missing: ${done.join(", ")}.`;
}
