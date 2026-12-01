import { z } from "zod";
import { McpRecordSubmissionInputShape } from "./mcpSubmission.schema";

const DAY_MS = 24 * 60 * 60 * 1000;
const { company, jobTitle, jobUrl, jobDescription, location, source, jobId, createNew } =
  McpRecordSubmissionInputShape;

export const OUTREACH_EVENTS = ["contacted", "reply_received", "ready_to_apply"] as const;
export type OutreachEvent = (typeof OUTREACH_EVENTS)[number];

// Input shape the MCP SDK turns into JSON schema, so no transforms here.
export const McpRecordOutreachInputShape = {
  event: z
    .enum(OUTREACH_EVENTS)
    .describe(
      "contacted: the user wrote to someone and awaits an answer. reply_received: they answered. ready_to_apply: the user has decided to apply but has not yet.",
    ),
  company: company.describe("If unknown, ask the user instead of guessing."),
  jobTitle: jobTitle.describe("If unknown, ask the user instead of guessing."),
  jobUrl,
  jobDescription,
  location,
  source,
  date: z
    .union([z.iso.date(), z.iso.datetime({ offset: true })])
    .optional()
    .describe("When it happened, YYYY-MM-DD or ISO-8601 datetime. Defaults to now."),
  message: z
    .string()
    .trim()
    .min(1)
    .max(5_000)
    .optional()
    .describe("What was asked or answered, and through which channel. Plain text."),
  contactName: z.string().trim().min(1).max(200).optional(),
  contactEmail: z.email().max(320).optional(),
  contactLinkedinUrl: z
    .url({ protocol: /^https$/, hostname: /^([a-z0-9-]+\.)?linkedin\.com$/ })
    .max(500)
    .optional(),
  contactRole: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe("Their part in this job, e.g. 'Recruiter' or 'Hiring Manager'. Omit if unknown."),
  followUpDate: z.iso
    .date()
    .optional()
    .describe("Create a follow-up task due on this day (YYYY-MM-DD). Only if the user asked."),
  jobId,
  createNew,
};

export const McpRecordOutreachSchema = z
  .object(McpRecordOutreachInputShape)
  .refine((v) => !(v.jobId && v.createNew), {
    message: "Pass either jobId or createNew, not both",
  })
  .refine(
    (v) => v.contactName || !(v.contactEmail || v.contactLinkedinUrl || v.contactRole),
    { message: "contactName is required when other contact details are given" },
  )
  // Noon UTC keeps a bare date on the same calendar day.
  .transform(({ date, followUpDate, ...rest }) => ({
    ...rest,
    occurredAt: date
      ? new Date(date.includes("T") ? date : `${date}T12:00:00Z`)
      : new Date(),
    followUpAt: followUpDate ? new Date(`${followUpDate}T12:00:00Z`) : undefined,
  }))
  .refine((v) => v.occurredAt.getTime() <= Date.now() + DAY_MS, {
    message: "date cannot be in the future",
  })
  .refine((v) => !v.followUpAt || v.followUpAt.getTime() > Date.now() - DAY_MS, {
    message: "followUpDate cannot be in the past",
  });

export type McpRecordOutreachInput = z.infer<typeof McpRecordOutreachSchema>;
