export const MCP_SCOPE_APPLICATIONS = "applications:write";

// What a token may do, chosen when it is generated.
export const MCP_TOKEN_ACCESS = {
  full: ["jobs:write", "questions:write", "resume:write", MCP_SCOPE_APPLICATIONS],
  submissions: [MCP_SCOPE_APPLICATIONS],
} as const;

export type McpTokenAccess = keyof typeof MCP_TOKEN_ACCESS;

// Strict on purpose: record_submission may touch jobs curated in the app, which
// no earlier token could, so jobs:write must not imply it.
export function canRecordSubmissions(scopes: string[]): boolean {
  return scopes.includes(MCP_SCOPE_APPLICATIONS);
}

export function isSubmissionsOnly(scopes: string[]): boolean {
  return canRecordSubmissions(scopes) && scopes.length === 1;
}
