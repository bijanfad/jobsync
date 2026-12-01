import { McpRecordSubmissionSchema } from "@/models/mcpSubmission.schema";

const base = { submissionConfirmed: true, company: "Acme", jobTitle: "Engineer" };
const parse = (over: object) => McpRecordSubmissionSchema.safeParse({ ...base, ...over });

describe("McpRecordSubmissionSchema", () => {
  it.each([false, undefined, "true"])("rejects submissionConfirmed %j", (v) => {
    expect(parse({ submissionConfirmed: v }).success).toBe(false);
  });

  it.each(["javascript:alert(1)", "ftp://x.example/a", "not a url"])(
    "rejects jobUrl %s",
    (jobUrl) => expect(parse({ jobUrl }).success).toBe(false),
  );

  it("reads a bare date as noon UTC so it keeps its calendar day", () => {
    expect(parse({ appliedDate: "2026-01-05" }).data?.appliedDate?.toISOString()).toBe(
      "2026-01-05T12:00:00.000Z",
    );
  });

  it("rejects future dates, blank names and jobId with createNew", () => {
    expect(parse({ appliedDate: "2999-01-01" }).success).toBe(false);
    expect(parse({ company: "  " }).success).toBe(false);
    expect(parse({ jobId: "a", createNew: true }).success).toBe(false);
    expect(parse({ jobId: "a" }).success).toBe(true);
  });
});
