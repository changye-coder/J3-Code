import { describe, expect, it } from "vite-plus/test";

import { ENRICHED_INLINE_FILE_LINK_REGEX } from "./enrichedLinkPresentation";
import { markdownForNativeRendering } from "./markdownDocument";
const render = (markdown: string) =>
  markdownForNativeRendering(markdown, ENRICHED_INLINE_FILE_LINK_REGEX);

describe("bare URLs next to CJK text", () => {
  it.each([
    [
      "参考链接：https://github.com/pingdotgg/t3code",
      "参考链接：<https://github.com/pingdotgg/t3code>",
    ],
    [
      "详见 https://github.com/pingdotgg/t3code，这里有说明",
      "详见 <https://github.com/pingdotgg/t3code>，这里有说明",
    ],
  ])("are wrapped for the native renderer: %s", (markdown, expected) => {
    expect(render(markdown)).toBe(expected);
  });

  it.each(["Control: see https://github.com/pingdotgg/t3code here", "参考：<https://example.com>"])(
    "are left alone when md4c already decides them: %s",
    (markdown) => {
      expect(render(markdown)).toBe(markdown);
    },
  );
});

describe("single-tilde ranges", () => {
  it("escapes single tildes in prose while keeping double-tilde strikethrough, code, and URLs intact", () => {
    expect(
      render("累积到几百 MB~GB，每秒几百 MB~GB，~~删除~~，`a~b`，参考：https://example.com/~user"),
    ).toBe(
      "累积到几百 MB\\~GB，每秒几百 MB\\~GB，~~删除~~，`a~b`，参考：<https://example.com/~user>",
    );
    expect(render("literal \\\\~range~ stays uncrossed")).toBe(
      "literal \\\\\\~range\\~ stays uncrossed",
    );
  });
});
