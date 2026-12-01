import MarkdownIt from "markdown-it";
import prisma from "@/lib/db";
import { quoted } from "@/lib/mcp/untrusted";
import { canonicalPostingUrl, resolveSourceLabel } from "@/lib/jobs/postingUrl";
import { createJobRecord } from "@/lib/jobs/createJobRecord";
import { classifyDescriptionCompleteness } from "@/lib/jobs/descriptionCompleteness";
import {
  choiceMessage,
  findTarget,
  inUserQueue,
  SubmissionInputError,
  type StoredJob,
} from "@/lib/jobs/agentTarget";
import { changeJobStatus } from "@/lib/jobs/timeline";
import type { McpRecordSubmissionInput } from "@/models/mcpSubmission.schema";
import {
  resolveCompany,
  resolveJobSource,
  resolveJobStatus,
  resolveJobTitle,
  resolveJobType,
  resolveLocation,
} from "./resolve";

// html:false escapes raw HTML, as in createJobFromNames.
const md = new MarkdownIt({ html: false, linkify: false, breaks: true });

export type RecordSubmissionResult =
  | { outcome: "created" | "updated" | "unchanged"; jobId: string; message: string }
  | { outcome: "needs_choice"; message: string };

export async function recordSubmission(
  input: McpRecordSubmissionInput,
  userId: string,
  tokenName: string,
): Promise<RecordSubmissionResult> {
  return inUserQueue(userId, () => recordSubmissionNow(input, userId, tokenName));
}

async function recordSubmissionNow(
  input: McpRecordSubmissionInput,
  userId: string,
  tokenName: string,
): Promise<RecordSubmissionResult> {
  // Before any write, so a bad id leaves nothing half-recorded.
  await assertOwnsDocuments(input, userId);

  const found = await findTarget(input, userId, tokenName);
  if (found.kind === "choice") {
    return { outcome: "needs_choice", message: choiceMessage(found.jobs) };
  }

  if (found.kind === "none") {
    const jobId = await createSubmission(input, userId, tokenName);
    await addNotes(jobId, input, userId);
    return {
      outcome: "created",
      jobId,
      message: `Recorded a new application: ${quoted(input.jobTitle)} at ${quoted(input.company)}, status Applied (id: ${jobId}).`,
    };
  }

  const changes = await applyToExisting(found.job, input, userId);
  changes.done.push(...(await addNotes(found.job.id, input, userId)));

  const name = `${quoted(found.job.JobTitle.label)} at ${quoted(found.job.Company.label)} (id: ${found.job.id})`;
  const kept = changes.kept.length ? ` Left unchanged: ${changes.kept.join("; ")}.` : "";
  return changes.done.length
    ? {
        outcome: "updated",
        jobId: found.job.id,
        message: `Recorded the application on ${name}: ${changes.done.join("; ")}.${kept}`,
      }
    : {
        outcome: "unchanged",
        jobId: found.job.id,
        message: `The application was already recorded on ${name}.${kept}`,
      };
}

async function assertOwnsDocuments(input: McpRecordSubmissionInput, userId: string) {
  const { resumeId, coverLetterId } = input;
  if (
    resumeId &&
    !(await prisma.resume.findFirst({
      where: { id: resumeId, profile: { userId } },
      select: { id: true },
    }))
  ) {
    throw new SubmissionInputError(
      "No resume with that id. Call list_application_documents for valid ids.",
    );
  }
  if (
    coverLetterId &&
    !(await prisma.coverLetter.findFirst({
      where: { id: coverLetterId, profile: { userId } },
      select: { id: true },
    }))
  ) {
    throw new SubmissionInputError(
      "No cover letter with that id. Call list_application_documents for valid ids.",
    );
  }
}

async function createSubmission(
  input: McpRecordSubmissionInput,
  userId: string,
  tokenName: string,
): Promise<string> {
  const description = input.jobDescription ?? "N/A";
  const sourceLabel = resolveSourceLabel(input.source, input.jobUrl);
  const [company, title, location, source, statusId] = await Promise.all([
    resolveCompany(input.company, userId),
    resolveJobTitle(input.jobTitle, userId),
    input.location ? resolveLocation(input.location, userId) : null,
    sourceLabel ? resolveJobSource(sourceLabel, userId) : null,
    resolveJobStatus("applied"),
  ]);
  const job = await createJobRecord({
    companyId: company.id,
    jobTitleId: title.id,
    locationId: location?.id ?? null,
    jobSourceId: source?.id ?? null,
    statusId,
    applied: true,
    appliedDate: input.appliedDate ?? new Date(),
    description: md.render(description),
    descriptionCompleteness: classifyDescriptionCompleteness(description),
    jobType: resolveJobType(),
    jobUrl: input.jobUrl ? canonicalPostingUrl(input.jobUrl) : null,
    resumeId: input.resumeId ?? null,
    coverLetterId: input.coverLetterId ?? null,
    userId,
    createdVia: tokenName,
  });
  return job.id;
}

// Fills gaps only. Anything already on the job stays as it is.
async function applyToExisting(
  job: StoredJob,
  input: McpRecordSubmissionInput,
  userId: string,
): Promise<{ done: string[]; kept: string[] }> {
  const done: string[] = [];
  const kept: string[] = [];
  const data: Record<string, unknown> = {};

  if (input.resumeId && input.resumeId !== job.resumeId) {
    if (job.resumeId) kept.push("a different resume is already linked");
    else {
      data.resumeId = input.resumeId;
      done.push("resume linked");
    }
  }
  if (input.coverLetterId && input.coverLetterId !== job.coverLetterId) {
    if (job.coverLetterId) kept.push("a different cover letter is already linked");
    else {
      data.coverLetterId = input.coverLetterId;
      done.push("cover letter linked");
    }
  }
  if (input.jobUrl && !job.jobUrl) {
    data.jobUrl = canonicalPostingUrl(input.jobUrl);
    done.push("URL added");
  }
  if (input.location && !job.locationId) {
    data.locationId = (await resolveLocation(input.location, userId)).id;
    done.push("location added");
  }
  const sourceLabel = resolveSourceLabel(input.source, input.jobUrl);
  if (sourceLabel && !job.jobSourceId) {
    data.jobSourceId = (await resolveJobSource(sourceLabel, userId)).id;
    done.push("source added");
  }
  // Otherwise a dismissed job would stay hidden from the jobs list.
  if (job.discoveryStatus === "new" || job.discoveryStatus === "dismissed") {
    data.discoveryStatus = "accepted";
    done.push("accepted from discovered jobs");
  }

  // Only ever forward: Interview, Offer, Rejected and so on are left alone.
  const status = job.Status.value;
  const notYetApplied =
    status === "new" ||
    status === "draft" ||
    (!job.applied && (status === "expired" || status === "archived"));

  if (notYetApplied) {
    await changeJobStatus({
      jobId: job.id,
      userId,
      statusId: await resolveJobStatus("applied"),
      jobFields: {
        ...data,
        appliedDate: job.appliedDate ?? input.appliedDate ?? new Date(),
      },
    });
    done.unshift("status set to Applied");
  } else {
    if (status !== "applied") kept.push(`status is ${job.Status.label}`);
    if (!job.appliedDate) {
      data.applied = true;
      data.appliedDate = input.appliedDate ?? new Date();
      done.push("applied date added");
    }
    if (Object.keys(data).length > 0) {
      await prisma.job.update({ where: { id: job.id, userId }, data });
    }
  }
  return { done, kept };
}

// Notes are added, never edited. An identical one is not added twice.
async function addNotes(
  jobId: string,
  input: McpRecordSubmissionInput,
  userId: string,
): Promise<string[]> {
  const done: string[] = [];
  const wanted: [label: string, html: string][] = [];
  if (input.confirmationNumber) {
    const safe = md.utils.escapeHtml(input.confirmationNumber);
    wanted.push(["confirmation number saved", `<p>Confirmation number: ${safe}</p>`]);
  }
  if (input.notes) wanted.push(["note added", md.render(input.notes).trim()]);

  for (const [label, content] of wanted) {
    const existing = await prisma.note.findFirst({
      where: { jobId, userId, content },
      select: { id: true },
    });
    if (existing) continue;
    await prisma.note.create({ data: { jobId, userId, content } });
    done.push(label);
  }
  return done;
}
