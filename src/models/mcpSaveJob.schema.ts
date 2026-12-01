import { z } from "zod";
import { McpAddJobInputShape } from "./mcp.schema";
import { McpRecordSubmissionInputShape } from "./mcpSubmission.schema";

const { company, jobTitle, location, jobId, createNew } = McpRecordSubmissionInputShape;
const { workplaceType, tags } = McpAddJobInputShape;

export const McpSaveJobInputShape = {
  jobUrl: z
    .url({ protocol: /^https?$/ })
    .max(2000)
    .describe("The link the user shared."),
  company,
  jobTitle: jobTitle.describe("Exactly as in the posting."),
  jobDescription: z
    .string()
    .trim()
    .min(200)
    .max(50_000)
    .describe(
      "The complete posting text in its original language, as Markdown: tasks, requirements, benefits, contact. Never summarize, and never invent. If you cannot read the full page (login wall, blocked), do not guess: ask the user to paste the text.",
    ),
  location,
  source: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .optional()
    .describe(
      "The site the job was found on. Detected from the link for LinkedIn, StepStone, Indeed, XING and other known boards; state it for any other site, or when the user found the job somewhere other than the link.",
    ),
  jobType: z
    .enum(["Full-time", "Part-time", "Contract"])
    .optional()
    .describe("Only if the posting states it."),
  workplaceType,
  salaryRange: z.string().trim().min(1).max(200).optional().describe("Only if the posting states it."),
  dueDate: z.iso.date().optional().describe("Application deadline, only if stated (YYYY-MM-DD)."),
  tags: tags.describe("Skills the posting asks for, at most 10."),
  jobId,
  createNew,
};

export const McpSaveJobSchema = z
  .object(McpSaveJobInputShape)
  .refine((v) => !(v.jobId && v.createNew), {
    message: "Pass either jobId or createNew, not both",
  })
  .transform(({ dueDate, ...rest }) => ({
    ...rest,
    dueDate: dueDate ? new Date(`${dueDate}T12:00:00Z`) : undefined,
  }));

export type McpSaveJobInput = z.infer<typeof McpSaveJobSchema>;
