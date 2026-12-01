const auth = vi.hoisted(() => ({ scopes: [] as string[] }));
vi.mock("@/lib/mcp/auth", () => ({
  resolveMcpToken: vi.fn(async () => ({
    ok: true,
    userId: "user-1",
    tokenName: "test",
    scopes: auth.scopes,
  })),
}));
vi.mock("@/lib/jobs/recordSubmission", () => ({ recordSubmission: vi.fn() }));

import { POST } from "@/app/api/mcp/route";
import { recordSubmission } from "@/lib/jobs/recordSubmission";
import { MCP_TOKEN_ACCESS } from "@/lib/mcp/scopes";

async function rpc(method: string, params: object) {
  const res = await POST(
    new Request("http://localhost/api/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
  return (await res.json()).result;
}
const toolNames = async () =>
  (await rpc("tools/list", {})).tools.map((t: { name: string }) => t.name);
const initialize = () =>
  rpc("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "spec", version: "1" },
  });
const args = { submissionConfirmed: true, company: "Acme", jobTitle: "Engineer" };

describe("MCP submission access", () => {
  it("limits a submissions-only token to the four agent tools", async () => {
    auth.scopes = [...MCP_TOKEN_ACCESS.submissions];
    expect(await toolNames()).toEqual([
      "save_job",
      "record_submission",
      "record_outreach",
      "list_application_documents",
    ]);
    const { instructions } = await initialize();
    expect(instructions).toContain("record_submission");
    expect(instructions.length).toBeLessThanOrEqual(512);
    const denied = await rpc("tools/call", { name: "review_resume", arguments: {} });
    expect(denied.isError).toBe(true);
  });

  it("gives a full token every tool", async () => {
    auth.scopes = [...MCP_TOKEN_ACCESS.full];
    expect(await toolNames()).toHaveLength(13);
  });

  it("does not widen tokens created before this feature", async () => {
    auth.scopes = ["jobs:write", "questions:write", "resume:write"];
    expect(await toolNames()).not.toContain("record_submission");
    expect((await initialize()).instructions).toBeUndefined();
    const denied = await rpc("tools/call", { name: "record_submission", arguments: args });
    expect(denied.isError).toBe(true);
    expect(recordSubmission).not.toHaveBeenCalled();
  });

  it("hides internal error details", async () => {
    auth.scopes = [...MCP_TOKEN_ACCESS.submissions];
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(recordSubmission).mockRejectedValue(new Error("postgres://secret"));
    const result = await rpc("tools/call", { name: "record_submission", arguments: args });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).not.toContain("secret");
  });
});
