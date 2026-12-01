import { hasHiddenChars, quoted } from "@/lib/mcp/untrusted";
import { McpRecordSubmissionSchema } from "@/models/mcpSubmission.schema";

const cp = String.fromCodePoint;
const ok = (jobTitle: string) =>
  McpRecordSubmissionSchema.safeParse({ submissionConfirmed: true, company: "Acme", jobTitle }).success;

describe("hidden characters", () => {
  // Newline, NUL, zero width, bidi, separators, Hangul fillers, braille blank,
  // combining grapheme joiner, variation selectors, tag characters.
  it.each([0x0a, 0x00, 0x200b, 0x202e, 0x2028, 0x115f, 0x3164, 0xffa0, 0x2800, 0x034f, 0xfe00, 0xe0100, 0xe0041])(
    "U+%i is rejected raw or as an entity, and stripped from replies",
    (code) => {
      expect(hasHiddenChars(`a${cp(code)}b`)).toBe(true);
      expect(ok(`a${cp(code)}b`)).toBe(false);
      expect(ok(`a&#${code};b`)).toBe(false);
      expect(ok(`a&#x${code.toString(16)};b`)).toBe(false);
      expect(quoted(`a${cp(code)}b`)).toBe('"a b"');
    },
  );

  it("handles impossible entities without throwing", () => {
    expect(ok("a&#99999999;b")).toBe(false);
    expect(ok("a&#xFFFFFFF;b")).toBe(false);
  });

  it.each(["R&D Engineer", "R&amp;D", "Entwickler (m/w/d) – Köln", "C++ / C#", "開発者", `Barista ${cp(0x2615, 0xfe0f)}`])(
    "accepts %s",
    (title) => expect(ok(title)).toBe(true),
  );

  it.each([
    ["only emoji selectors", cp(0xfe0f).repeat(3)],
    ["selectors between letters", `a${cp(0xfe0f)}b`],
    ["a run of selectors", `${cp(0x2615)}${cp(0xfe0f).repeat(4)}`],
    ["a selector after a digit", `1${cp(0xfe0f)}`],
    ["nested entities", "a&amp;amp;#8203;b"],
    ["deeply nested entities", "a&" + "amp;".repeat(12) + "#8203;b"],
    ["nested impossible entities", "a&amp;amp;#99999999;b"],
  ])("rejects %s", (_name, title) => expect(ok(title)).toBe(false));
});
