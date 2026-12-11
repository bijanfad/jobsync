import { authConfig } from "@/auth.config";

const authorized = (path: string, headers: Record<string, string> = {}, user?: object) =>
  (authConfig.callbacks as any).authorized({
    auth: user ? { user } : null,
    request: { nextUrl: new URL(`http://localhost${path}`), headers: new Headers(headers) },
  });

describe("proxy authorized() for /api/jobs", () => {
  it("lets a bearer-token request reach /api/jobs, whose route checks the token", () => {
    expect(authorized("/api/jobs", { authorization: "Bearer abc" })).toBe(true);
  });

  it("still requires a session for /api/jobs without a token", () => {
    expect(authorized("/api/jobs")).toBe(false);
    expect(authorized("/api/jobs", {}, { id: "u" })).toBe(true);
  });

  it("does not let a bearer header past the proxy on other API routes", () => {
    expect(authorized("/api/jobs/export", { authorization: "Bearer abc" })).toBe(false);
    expect(authorized("/api/backup/export", { authorization: "Bearer abc" })).toBe(false);
  });
});
