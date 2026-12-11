import { GET } from "@/app/api/jobs/route";
import { auth } from "@/auth";
import { resolveMcpToken } from "@/lib/mcp/auth";
import { listJobsForApi } from "@/lib/jobs/jobListApi";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/mcp/auth", () => ({ resolveMcpToken: vi.fn() }));
vi.mock("@/lib/mcp/rate-limit", () => ({
  checkMcpRateLimit: vi.fn(() => ({ allowed: true, resetIn: 0 })),
}));
vi.mock("@/lib/jobs/jobListApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/jobs/jobListApi")>()),
  listJobsForApi: vi.fn(),
}));

const result = { total: 0, offset: 0, limit: 50, jobs: [] };
const req = (query = "", headers: Record<string, string> = {}) =>
  new Request(`http://localhost/api/jobs${query}`, { headers });

describe("GET /api/jobs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (listJobsForApi as any).mockResolvedValue(result);
  });

  it("serves a full-access token's user", async () => {
    (resolveMcpToken as any).mockResolvedValue({
      ok: true,
      userId: "user-1",
      scopes: ["jobs:write"],
      tokenName: "t",
    });

    const res = await GET(
      req("?status=applied&minScore=70&limit=10&includeDescription=true&bogus=1", {
        authorization: "Bearer abc",
      }),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(result);
    expect(listJobsForApi).toHaveBeenCalledWith("user-1", {
      status: "applied",
      minScore: 70,
      limit: 10,
      includeDescription: true,
    });
    expect(auth).not.toHaveBeenCalled();
  });

  it("rejects an invalid token", async () => {
    (resolveMcpToken as any).mockResolvedValue({ ok: false, status: 401, error: "Invalid token" });

    const res = await GET(req("", { authorization: "Bearer nope" }));

    expect(res.status).toBe(401);
    expect(listJobsForApi).not.toHaveBeenCalled();
  });

  it("rejects a submissions-only token", async () => {
    (resolveMcpToken as any).mockResolvedValue({
      ok: true,
      userId: "user-1",
      scopes: ["applications:write"],
      tokenName: "t",
    });

    const res = await GET(req("", { authorization: "Bearer abc" }));

    expect(res.status).toBe(403);
  });

  it("falls back to the browser session", async () => {
    (auth as any).mockResolvedValue({ user: { id: "user-2" } });

    const res = await GET(req());

    expect(res.status).toBe(200);
    expect(listJobsForApi).toHaveBeenCalledWith("user-2", {});
  });

  it("returns 401 with neither token nor session", async () => {
    (auth as any).mockResolvedValue(null);

    const res = await GET(req());

    expect(res.status).toBe(401);
  });

  it("returns 400 for a bad query", async () => {
    (auth as any).mockResolvedValue({ user: { id: "user-2" } });

    const res = await GET(req("?limit=9999"));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("limit");
  });
});
