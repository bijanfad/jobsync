import { canonicalPostingUrl, resolveSourceLabel, sourceFromUrl } from "@/lib/jobs/postingUrl";

describe("canonicalPostingUrl", () => {
  it.each([
    ["https://de.linkedin.com/jobs/view/dev-at-acme-4012345678?trk=x", "https://www.linkedin.com/jobs/view/4012345678"],
    ["https://www.linkedin.com/comm/jobs/view/4012345678/", "https://www.linkedin.com/jobs/view/4012345678"],
    ["https://www.linkedin.com/jobs/collections/recommended/?currentJobId=4012345678", "https://www.linkedin.com/jobs/view/4012345678"],
    ["https://www.stepstone.de/stellenangebote--Dev-Berlin-Acme--12345678-inline.html?rltr=1", "https://www.stepstone.de/stellenangebote--Dev-Berlin-Acme--12345678-inline.html"],
    ["https://de.indeed.com/jobs?q=x&vjk=0123456789abcdef", "https://de.indeed.com/viewjob?jk=0123456789abcdef"],
  ])("%s", (input, expected) => expect(canonicalPostingUrl(input)).toBe(expected));

  it.each([
    "https://linkedin.com.evil.example/jobs/view/4012345678",
    "https://www.linkedin.com/in/anna?currentJobId=4012345678",
    "https://acme.example/jobs?id=7",
  ])("leaves %s alone", (url) => expect(canonicalPostingUrl(url)).toBe(url));
});

describe("source", () => {
  it.each([
    ["https://de.linkedin.com/x", "LinkedIn"],
    ["https://www.stepstone.de/x", "StepStone"],
    ["https://evil-linkedin.com/x", undefined],
    ["https://linkedin.com.evil.example/x", undefined],
    ["nonsense", undefined],
  ])("%s is %s", (url, label) => expect(sourceFromUrl(url)).toBe(label));

  it("trusts a board link over the stated source, but not a hosted form", () => {
    expect(resolveSourceLabel("Google", "https://www.stepstone.de/x")).toBe("StepStone");
    expect(resolveSourceLabel("XING", "https://jobs.lever.co/x")).toBe("XING");
    expect(resolveSourceLabel(undefined, "https://jobs.lever.co/x")).toBe("Company website");
  });
});
