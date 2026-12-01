import MarkdownIt from "markdown-it";
import prisma from "@/lib/db";
import { quoted } from "@/lib/mcp/untrusted";
import { normalizeJobUrl } from "@/lib/scraper/utils";
import {
  choiceMessage,
  findTarget,
  inUserQueue,
  storedCompanyKey,
  type StoredJob,
} from "@/lib/jobs/agentTarget";
import { canonicalPostingUrl, resolveSourceLabel } from "@/lib/jobs/postingUrl";
import { createJobRecord } from "@/lib/jobs/createJobRecord";
import { classifyDescriptionCompleteness } from "@/lib/jobs/descriptionCompleteness";
import { setJobCurrentStage } from "@/lib/jobs/timeline";
import type { McpRecordOutreachInput, OutreachEvent } from "@/models/mcpOutreach.schema";
import {
  resolveCompany,
  resolveContactRole,
  resolveJobSource,
  resolveJobStageType,
  resolveJobStatus,
  resolveJobTitle,
  resolveJobType,
  resolveLocation,
} from "./resolve";

const md = new MarkdownIt({ html: false, linkify: false, breaks: true });
const esc = md.utils.escapeHtml;

// All three sit under Draft: the job has not been applied to. Listed in order.
const STAGES: [OutreachEvent, label: string][] = [
  ["contacted", "Contacted – waiting for reply"],
  ["reply_received", "Reply received"],
  ["ready_to_apply", "Ready to apply"],
];

export function recordOutreach(
  input: McpRecordOutreachInput,
  userId: string,
  tokenName: string,
): Promise<string> {
  return inUserQueue(userId, async () => {
    const found = await findTarget(input, userId, tokenName);
    if (found.kind === "choice") return choiceMessage(found.jobs);

    const done: string[] = [];
    const kept: string[] = [];
    const job =
      found.kind === "job"
        ? found.job
        : await createDraft(input, userId, tokenName);
    if (found.kind === "job") await fillGaps(job, input, userId, done);
    else done.push("job added as Draft, not applied");

    const isNew = await recordStage(job, input, userId, done, kept);
    if (input.contactName) await linkContact(job, input, userId, done, kept);
    // Only for news: a retried reply must not close a follow-up set since.
    if (isNew && input.event === "reply_received") {
      await completeFollowUps(job, userId, done);
    }
    if (input.followUpAt) await addFollowUp(job, input, userId, done);

    const name = `${quoted(job.JobTitle.label)} at ${quoted(job.Company.label)} (id: ${job.id})`;
    const note = kept.length ? ` Note: ${kept.join("; ")}.` : "";
    return done.length
      ? `Recorded on ${name}: ${done.join("; ")}.${note}`
      : `Already recorded on ${name}.${note}`;
  });
}

async function createDraft(
  input: McpRecordOutreachInput,
  userId: string,
  tokenName: string,
): Promise<StoredJob> {
  const description = input.jobDescription ?? "N/A";
  const sourceLabel = resolveSourceLabel(input.source, input.jobUrl);
  const [company, title, location, source, statusId] = await Promise.all([
    resolveCompany(input.company, userId),
    resolveJobTitle(input.jobTitle, userId),
    input.location ? resolveLocation(input.location, userId) : null,
    sourceLabel ? resolveJobSource(sourceLabel, userId) : null,
    resolveJobStatus("draft"),
  ]);
  const created = await createJobRecord({
    companyId: company.id,
    jobTitleId: title.id,
    locationId: location?.id ?? null,
    jobSourceId: source?.id ?? null,
    statusId,
    description: md.render(description),
    descriptionCompleteness: classifyDescriptionCompleteness(description),
    jobType: resolveJobType(),
    jobUrl: input.jobUrl ? canonicalPostingUrl(input.jobUrl) : null,
    userId,
    createdVia: tokenName,
  });
  return {
    ...created,
    Status: { value: "draft", label: "Draft" },
    JobTitle: { label: title.label },
    Company: { label: company.label },
  };
}

async function fillGaps(
  job: StoredJob,
  input: McpRecordOutreachInput,
  userId: string,
  done: string[],
) {
  const data: Record<string, unknown> = {};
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
  if (job.discoveryStatus === "new" || job.discoveryStatus === "dismissed") {
    data.discoveryStatus = "accepted";
    done.push("accepted from discovered jobs");
  }
  if (Object.keys(data).length > 0) {
    await prisma.job.update({ where: { id: job.id, userId }, data });
  }
}

async function recordStage(
  job: StoredJob,
  input: McpRecordOutreachInput,
  userId: string,
  done: string[],
  kept: string[],
): Promise<boolean> {
  // Applied, interviewing or closed: keep the status, save the words as a note.
  if (job.applied || !["new", "draft"].includes(job.Status.value)) {
    kept.push(`status left at ${job.Status.label}`);
    return addNote(job.id, input.message, userId, done);
  }

  const rank = STAGES.findIndex(([event]) => event === input.event);
  const label = STAGES[rank][1];
  // Resolved outside the transaction: it writes through the base client. In
  // order, so the Library lists the three the way they happen.
  const draftId = await resolveJobStatus("draft");
  const typeIds: string[] = [];
  for (const [, name] of STAGES) {
    typeIds.push((await resolveJobStageType(name, userId, draftId)).id);
  }

  const stages = await prisma.jobStage.findMany({
    where: { jobId: job.id, Job: { userId }, stageTypeId: { in: typeIds } },
    select: { stageTypeId: true, notes: true, isCurrent: true },
  });
  const same = stages.find((s) => s.stageTypeId === typeIds[rank]);
  if (same) {
    return same.notes !== (input.message ?? null)
      ? addNote(job.id, input.message, userId, done)
      : false;
  }

  // The step still goes on the timeline if a later one is already there, but
  // it does not pull the job back to it.
  const furthest = Math.max(-1, ...stages.map((s) => typeIds.indexOf(s.stageTypeId)));
  const moveTo = rank > furthest;
  await prisma.$transaction(async (tx: any) => {
    // Re-read inside the transaction: the app may have changed it meanwhile.
    const fresh = await tx.job.findFirst({
      where: { id: job.id, userId, applied: false },
      select: { Status: { select: { value: true } } },
    });
    const stillOpen = !!fresh && ["new", "draft"].includes(fresh.Status.value);
    const stage = await tx.jobStage.create({
      data: {
        jobId: job.id,
        stageTypeId: typeIds[rank],
        occurredAt: input.occurredAt,
        notes: input.message ?? null,
      },
    });
    if (moveTo && stillOpen) {
      await setJobCurrentStage(tx, { jobId: job.id, stageId: stage.id, userId });
    }
  });
  done.push(moveTo ? `stage set to "${label}"` : `"${label}" added to the timeline`);
  return true;
}

async function addNote(
  jobId: string,
  message: string | undefined,
  userId: string,
  done: string[],
): Promise<boolean> {
  if (!message) return false;
  const content = md.render(message).trim();
  const where = { jobId, userId, content };
  if (await prisma.note.findFirst({ where, select: { id: true } })) return false;
  await prisma.note.create({ data: where });
  done.push("note added");
  return true;
}

async function linkContact(
  job: StoredJob,
  input: McpRecordOutreachInput,
  userId: string,
  done: string[],
  kept: string[],
) {
  const name = input.contactName!;
  const email = input.contactEmail;
  const linkedinUrl = input.contactLinkedinUrl && normalizeJobUrl(input.contactLinkedinUrl);
  const sameText = (value: string) => ({
    // Insensitive equals becomes ILIKE, where these are wildcards.
    equals: value.replace(/[\\%_]/g, "\\$&"),
    mode: "insensitive" as const,
  });

  // A name alone is not identity, so it only counts within the same company,
  // and never against someone whose known email or profile differs.
  const matches = await prisma.contact.findMany({
    where: {
      createdBy: userId,
      OR: [
        ...(email ? [{ email: sameText(email) }] : []),
        ...(linkedinUrl ? [{ linkedinUrl }] : []),
        {
          name: sameText(name),
          Company: { value: storedCompanyKey(job.Company.label) },
          AND: [
            ...(email ? [{ OR: [{ email: null }, { email: sameText(email) }] }] : []),
            ...(linkedinUrl ? [{ OR: [{ linkedinUrl: null }, { linkedinUrl }] }] : []),
          ],
        },
      ],
    },
    select: { id: true, name: true, email: true, linkedinUrl: true, lastContactedAt: true },
    take: 2,
  });
  if (matches.length > 1) {
    kept.push(`several contacts match ${quoted(name)}, so none was linked`);
    return;
  }

  let contactId: string;
  const [match] = matches;
  if (match) {
    contactId = match.id;
    const data: Record<string, unknown> = {};
    if (email && !match.email) data.email = email;
    if (linkedinUrl && !match.linkedinUrl) data.linkedinUrl = linkedinUrl;
    if (
      input.event !== "ready_to_apply" &&
      (!match.lastContactedAt || match.lastContactedAt < input.occurredAt)
    ) {
      data.lastContactedAt = input.occurredAt;
    }
    if (Object.keys(data).length > 0) {
      await prisma.contact.updateMany({ where: { id: contactId, createdBy: userId }, data });
    }
  } else {
    const company = await resolveCompany(job.Company.label, userId);
    const contact = await prisma.contact.create({
      data: {
        name,
        email: email ?? null,
        linkedinUrl: linkedinUrl ?? null,
        companyId: company.id,
        lastContactedAt: input.event === "ready_to_apply" ? null : input.occurredAt,
        createdBy: userId,
      },
    });
    contactId = contact.id;
    done.push(`contact ${quoted(name)} added`);
  }

  // Any role counts as linked; the user may have corrected the role since.
  const linked = await prisma.jobContact.findFirst({
    where: { jobId: job.id, contactId, Job: { userId } },
    select: { id: true },
  });
  if (linked) return;
  const role = await resolveContactRole(input.contactRole ?? "Contact", userId);
  await prisma.jobContact.create({ data: { jobId: job.id, contactId, roleId: role.id } });
  done.push(`${quoted(match?.name ?? name)} linked to the job`);
}

// Tasks have no job relation, so the job id in the description is the link.
const followUpMarker = (jobId: string) => `JobSync job: ${jobId}`;
const followUps = (jobId: string, userId: string) => ({
  userId,
  title: { startsWith: "Follow up: " },
  description: { contains: followUpMarker(jobId) },
});

async function addFollowUp(
  job: StoredJob,
  input: McpRecordOutreachInput,
  userId: string,
  done: string[],
) {
  // In any status: a retry must not bring back one the user finished.
  const existing = await prisma.task.findFirst({
    where: { ...followUps(job.id, userId), dueDate: input.followUpAt },
    select: { id: true },
  });
  if (existing) return;
  const who = input.contactName ? `<p>Contact: ${esc(input.contactName)}</p>` : "";
  await prisma.task.create({
    data: {
      userId,
      title: `Follow up: ${job.JobTitle.label} at ${job.Company.label}`,
      description: `${who}<p>${followUpMarker(job.id)}</p>`,
      dueDate: input.followUpAt,
    },
  });
  done.push(`follow-up task due ${input.followUpAt!.toISOString().slice(0, 10)}`);
}

async function completeFollowUps(job: StoredJob, userId: string, done: string[]) {
  const { count } = await prisma.task.updateMany({
    where: {
      ...followUps(job.id, userId),
      status: { in: ["in-progress", "needs-attention"] },
    },
    data: { status: "complete", percentComplete: 100 },
  });
  if (count > 0) done.push("follow-up task completed");
}
