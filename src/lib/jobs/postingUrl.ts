import { normalizeJobUrl } from "@/lib/scraper/utils";

// Job boards link to one posting in many ways (search panel, slug, country
// subdomain, tracking). Reduces the known ones to a single stable URL, so a
// posting shared twice is recognised; everything else is only normalized.
export function canonicalPostingUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return raw;
  }
  const host = url.hostname.toLowerCase();

  if (isHost(host, "linkedin.com")) {
    const id =
      /^\/(?:comm\/)?jobs\/view\/(?:[^/]*-)?(\d{6,})\/?$/.exec(url.pathname)?.[1] ??
      (url.pathname.startsWith("/jobs/") ? numeric(url.searchParams.get("currentJobId")) : null);
    if (id) return `https://www.linkedin.com/jobs/view/${id}`;
  }
  if (/^(www\.)?stepstone\.[a-z]{2}$/.test(host)) {
    const id = /--(\d{5,})(?:-inline)?\.html$/.exec(url.pathname);
    if (id) return `https://${host.startsWith("www.") ? host : `www.${host}`}${url.pathname}`;
  }
  if (isHost(host, "indeed.com")) {
    const key = url.searchParams.get("jk") ?? url.searchParams.get("vjk");
    if (key && /^[0-9a-f]{16}$/i.test(key)) return `https://${host}/viewjob?jk=${key.toLowerCase()}`;
  }
  return normalizeJobUrl(raw);
}

const isHost = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);
const numeric = (value: string | null) => (value && /^\d{6,}$/.test(value) ? value : null);

const SOURCES: [domain: RegExp, label: string][] = [
  [/(^|\.)linkedin\.com$/, "LinkedIn"],
  [/(^|\.)stepstone\.[a-z]{2}$/, "StepStone"],
  [/(^|\.)indeed\.(com|[a-z]{2})$/, "Indeed"],
  [/(^|\.)xing\.com$/, "XING"],
  [/(^|\.)arbeitsagentur\.de$/, "Bundesagentur für Arbeit"],
  [/(^|\.)arbeitnow\.com$/, "Arbeitnow"],
  [/(^|\.)germantechjobs\.de$/, "GermanTechJobs"],
  [/(^|\.)glassdoor\.(com|[a-z]{2})$/, "Glassdoor"],
  [/(^|\.)monster\.(com|[a-z]{2})$/, "Monster"],
  [/(^|\.)wellfound\.com$/, "Wellfound"],
  [/(^|\.)welcometothejungle\.com$/, "Welcome to the Jungle"],
  [/(^|\.)kimeta\.de$/, "Kimeta"],
  [/(^|\.)jobware\.de$/, "Jobware"],
  [/(^|\.)stellenanzeigen\.de$/, "stellenanzeigen.de"],
];

// Hosted application forms. They say who runs the form, not where the user
// found the job, so a stated source beats them.
const FORM_HOSTS =
  /(^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com|smartrecruiters\.com|personio\.(de|com)|recruitee\.com|workable\.com|myworkdayjobs\.com|softgarden\.io)$/;

// Where the posting was found, from its link. Undefined for an unknown site.
export function sourceFromUrl(raw: string | undefined): string | undefined {
  if (!raw || !URL.canParse(raw)) return undefined;
  const host = new URL(raw).hostname.toLowerCase();
  return SOURCES.find(([domain]) => domain.test(host))?.[1];
}

// A known board's link is a fact; what the agent says about it is a guess.
export function resolveSourceLabel(stated: string | undefined, jobUrl: string | undefined) {
  const board = sourceFromUrl(jobUrl);
  if (board || stated) return board ?? stated;
  const hosted =
    !!jobUrl && URL.canParse(jobUrl) && FORM_HOSTS.test(new URL(jobUrl).hostname.toLowerCase());
  return hosted ? "Company website" : undefined;
}
