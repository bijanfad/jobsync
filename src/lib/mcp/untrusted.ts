import { decodeHtml } from "@/lib/scraper/html";

// Characters that show nothing or reorder what is shown: control, separator,
// format, and the "default ignorable" ones (fillers, variation selectors, tag
// characters), plus the blank braille pattern. They can fake new lines or carry
// text the user never sees.
const HIDDEN =
  /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u{2800}]/u;
const HIDDEN_RUNS = new RegExp(`${HIDDEN.source}+`, "gu");
// Emoji presentation: common in titles, harmless, stripped from replies anyway.
const EMOJI_STYLE = /\u{FE0F}/gu;

// Checks the decoded form too, because that is what resolve.ts stores.
export function hasHiddenChars(value: string): boolean {
  let decoded: string;
  try {
    decoded = decodeHtml(value);
  } catch {
    return true; // an entity for a code point that does not exist
  }
  return [value, decoded].some((v) => HIDDEN.test(v.replace(EMOJI_STYLE, "")));
}

const clean = (value: string) => value.replace(HIDDEN_RUNS, " ");

// Saved labels can come from scraped postings, so a reply quotes them as JSON
// strings: they cannot close the quote or start a line of their own.
export const quoted = (value: string) => JSON.stringify(clean(value));

export const untrustedJson = (value: unknown) =>
  JSON.stringify(value, (_key, v) => (typeof v === "string" ? clean(v) : v));
