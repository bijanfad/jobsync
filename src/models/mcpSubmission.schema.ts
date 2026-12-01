import { z } from "zod";
import { hasHiddenChars } from "@/lib/mcp/untrusted";

const DAY_MS = 24 * 60 * 60 * 1000;

// One line of visible text.
export const oneLine = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !hasHiddenChars(v), "must not contain control or invisible characters");

// Input shape the MCP SDK turns into JSON schema, so no transforms here.
export const McpRecordSubmissionInputShape = {
  submissionConfirmed: z
    .literal(true)
    .describe(
      "Set true only after you saw the site confirm the application was received. Never for a draft, a failed attempt or an unconfirmed submission.",
    ),
  company: oneLine(200),
  jobTitle: oneLine(200),
  jobUrl: z
    .url({ protocol: /^https?$/ })
    .max(2000)
    .optional()
    .describe("Direct URL to the job posting. Supply it whenever you have it."),
  jobDescription: z
    .string()
    .min(10)
    .max(50_000)
    .optional()
    .describe(
      "The complete job posting text. Saved only when a new record is created; an existing description is never changed.",
    ),
  location: oneLine(200).optional(),
  source: oneLine(200)
    .optional()
    .describe("Where you applied, e.g. 'LinkedIn' or 'company website'."),
  appliedDate: z
    .union([z.iso.date(), z.iso.datetime({ offset: true })])
    .optional()
    .describe("YYYY-MM-DD or ISO-8601 datetime. Defaults to now."),
  resumeId: z
    .string()
    .min(1)
    .optional()
    .describe("Id of the resume that was sent, from list_application_documents."),
  coverLetterId: z
    .string()
    .min(1)
    .optional()
    .describe("Id of the cover letter that was sent, from list_application_documents."),
  confirmationNumber: oneLine(200).optional(),
  notes: z
    .string()
    .trim()
    .min(1)
    .max(5_000)
    .optional()
    .describe("Short Markdown notes. Never include passwords or government ids."),
  jobId: z
    .string()
    .min(1)
    .optional()
    .describe("The existing job to update. Use an id this tool listed as a candidate."),
  createNew: z
    .boolean()
    .optional()
    .describe(
      "Create a separate record although similar jobs exist. Only after this tool listed candidates and the user said none of them is this application.",
    ),
};

export const McpRecordSubmissionSchema = z
  .object(McpRecordSubmissionInputShape)
  .transform(({ appliedDate, ...rest }) => ({
    ...rest,
    // Noon UTC keeps a date-only value on the same calendar day in Europe and
    // the Americas.
    appliedDate: appliedDate
      ? new Date(appliedDate.includes("T") ? appliedDate : `${appliedDate}T12:00:00Z`)
      : undefined,
  }))
  .refine((v) => !v.appliedDate || v.appliedDate.getTime() <= Date.now() + DAY_MS, {
    message: "appliedDate cannot be in the future",
  })
  .refine((v) => !(v.jobId && v.createNew), {
    message: "Pass either jobId or createNew, not both",
  });

export type McpRecordSubmissionInput = z.infer<typeof McpRecordSubmissionSchema>;
