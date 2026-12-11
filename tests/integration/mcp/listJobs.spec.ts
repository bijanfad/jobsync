import { randomUUID } from "node:crypto";

// Opt-in: MCP_TEST_DATABASE_URL must be a throwaway, migrated database.
const url = process.env.MCP_TEST_DATABASE_URL;

describe.skipIf(!url)("list_jobs and GET /api/jobs against Postgres", () => {
  let prisma: typeof import("@/lib/db").default;
  let POST: typeof import("@/app/api/mcp/route").POST;
  let GET: typeof import("@/app/api/jobs/route").GET;
  let statuses: Record<string, string>;
  let userId: string, otherId: string, token: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.MCP_ENABLED = "true";
    prisma = (await import("@/lib/db")).default;
    POST = (await import("@/app/api/mcp/route")).POST;
    GET = (await import("@/app/api/jobs/route")).GET;
    const { JOB_STATUSES } = await import("@/lib/constants");
    for (const { label, value } of JOB_STATUSES) {
      await prisma.jobStatus.upsert({ where: { value }, update: {}, create: { label, value } });
    }
    statuses = Object.fromEntries(
      (await prisma.jobStatus.findMany()).map((s) => [s.value, s.id]),
    );
  });
  afterAll(() => prisma?.$disconnect());

  async function makeUser() {
    const id = randomUUID();
    await prisma.user.create({
      data: { id, name: "T", email: `${id}@example.test`, password: "x" },
    });
    return id;
  }

  async function makeToken(owner: string, scopes: string[]) {
    const { generateToken } = await import("@/lib/mcp/tokens");
    const { plaintext, hash, prefix } = generateToken();
    await prisma.mcpAccessToken.create({
      data: {
        userId: owner,
        name: `Script ${randomUUID()}`,
        tokenHash: hash,
        tokenPrefix: prefix,
        scopes: JSON.stringify(scopes),
        expiresAt: new Date(Date.now() + 1e9),
      },
    });
    return plaintext;
  }

  async function seed(
    owner: string,
    title: string,
    status: string,
    over: Record<string, unknown> = {},
  ) {
    const { createJobRecord } = await import("@/lib/jobs/createJobRecord");
    const { resolveCompany, resolveJobTitle } = await import("@/lib/jobs/resolve");
    const { createdAt, ...rest } = over;
    const job = await createJobRecord({
      userId: owner,
      companyId: (await resolveCompany("Acme", owner)).id,
      jobTitleId: (await resolveJobTitle(title, owner)).id,
      statusId: statuses[status],
      description: `About the ${title} role`,
      jobType: "FT",
      ...rest,
    } as Parameters<typeof createJobRecord>[0]);
    // createJobRecord stamps createdAt itself; backdate it for date filters.
    if (createdAt) {
      await prisma.job.update({ where: { id: job.id }, data: { createdAt: createdAt as Date } });
    }
    return job;
  }

  beforeEach(async () => {
    userId = await makeUser();
    otherId = await makeUser();
    token = await makeToken(userId, ["jobs:write", "questions:write", "resume:write", "applications:write"]);
    await seed(userId, "Backend Engineer", "draft", { createdAt: new Date("2026-11-01") });
    await seed(userId, "Data Scientist", "applied", {
      createdAt: new Date("2026-12-05"),
      matchScore: 88,
      matchData: JSON.stringify({ analyzed: true }),
    });
    await seed(userId, "Dismissed Role", "draft", {
      createdAt: new Date("2026-10-01"),
      discoveryStatus: "dismissed",
    });
    await seed(otherId, "Someone Else's Job", "draft");
  });

  const get = (query = "", bearer = token) =>
    GET(
      new Request(`http://localhost/api/jobs${query}`, {
        headers: { authorization: `Bearer ${bearer}` },
      }),
    );

  it("returns only the token owner's jobs, newest first, without dismissed ones", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.total).toBe(2);
    expect(body.jobs.map((j: any) => j.title)).toEqual(["Data Scientist", "Backend Engineer"]);
    expect(body.jobs[0]).toMatchObject({ company: "Acme", status: "applied", matchScore: 88 });
    expect(body.jobs[0].description).toBeUndefined();
  });

  it("filters by status, score, date and text, and pages", async () => {
    const titles = async (q: string) =>
      (await (await get(q)).json()).jobs.map((j: any) => j.title);
    expect(await titles("?status=applied")).toEqual(["Data Scientist"]);
    expect(await titles("?minScore=80")).toEqual(["Data Scientist"]);
    expect(await titles("?since=2026-12-01")).toEqual(["Data Scientist"]);
    expect(await titles("?search=backend")).toEqual(["Backend Engineer"]);
    expect(await titles("?includeDismissed=true")).toHaveLength(3);
    expect(await titles("?limit=1&offset=1")).toEqual(["Backend Engineer"]);
    const withText = await (await get("?includeDescription=true&limit=1")).json();
    expect(withText.jobs[0].description).toBe("About the Data Scientist role");
  });

  it("rejects a bad token and a submissions-only token", async () => {
    expect((await get("", "nope")).status).toBe(401);
    const limited = await makeToken(userId, ["applications:write"]);
    expect((await get("", limited)).status).toBe(403);
  });

  it("serves the same list through the MCP list_jobs tool", async () => {
    const res = await POST(
      new Request("http://localhost/api/mcp", {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "list_jobs", arguments: { status: "draft" } },
        }),
      }),
    );
    const { result } = await res.json();
    const [header, json] = result.content[0].text.split("\n");
    expect(header).toBe("Jobs 1-1 of 1, newest first.");
    expect(JSON.parse(json).map((j: any) => j.title)).toEqual(["Backend Engineer"]);
  });
});
