import { decodeHtml } from "@/lib/scraper/html";

// Characters that show nothing or reorder what is shown: control, separator,
// format, and the "default ignorable" ones (fillers, variation selectors, tag
// characters), plus the blank braille pattern. They can fake new lines or carry
// text the user never sees.
const HIDDEN =
  /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u{2800}]/u;
const HIDDEN_RUNS = new RegExp(`${HIDDEN.source}+`, "gu");
// One emoji style selector directly after a pictograph is ordinary text. \p{Emoji}
// would also cover digits, so it is not used.
const EMOJI_STYLE = /(?<=\p{Extended_Pictographic})\u{FE0F}/gu;
const NUMERIC_ENTITY = /&#(?:\d+|x[0-9a-f]+);/i;
const MAX_DECODES = 5;

// Checks every decoded form: resolve.ts decodes before storing, and nesting
// entities must not let one through. Anything nested deeper, or still holding a
// numeric entity at the end, is not a name.
export function hasHiddenChars(value: string): boolean {
  let current = value;
  for (let i = 0; i < MAX_DECODES; i++) {
    if (HIDDEN.test(current.replace(EMOJI_STYLE, ""))) return true;
    const decoded = decodeHtml(current);
    if (decoded === current) return NUMERIC_ENTITY.test(current);
    current = decoded;
  }
  return true;
}

const clean = (value: string) => value.replace(HIDDEN_RUNS, " ");

// Saved labels can come from scraped postings, so a reply quotes them as JSON
// strings: they cannot close the quote or start a line of their own.
export const quoted = (value: string) => JSON.stringify(clean(value));

export const untrustedJson = (value: unknown) =>
  JSON.stringify(value, (_key, v) => (typeof v === "string" ? clean(v) : v));
