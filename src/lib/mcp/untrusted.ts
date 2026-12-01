// Control, line/paragraph separator and format (bidi, zero-width) characters:
// they can fake new lines or reorder what is shown, and no name needs them.
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const HIDDEN_RUNS = new RegExp(`${HIDDEN.source}+`, "gu");

export const hasHiddenChars = (value: string) => HIDDEN.test(value);

const clean = (value: string) => value.replace(HIDDEN_RUNS, " ");

// Saved labels can come from scraped postings, so a reply quotes them as JSON
// strings: they cannot close the quote or start a line of their own.
export const quoted = (value: string) => JSON.stringify(clean(value));

export const untrustedJson = (value: unknown) =>
  JSON.stringify(value, (_key, v) => (typeof v === "string" ? clean(v) : v));
