import { describe, expect, it } from "@effect/vitest";
import { mcpToolPresentation } from "./mcpToolPresentation.ts";

describe("mcpToolPresentation", () => {
  it.each(["javascript:alert(1)"])("ignores an invalid logo %s", (iconUrl) => {
    expect(
      mcpToolPresentation({
        serverName: "weather",
        toolName: "get_weather",
        iconUrl,
        title: "x".repeat(161),
      }),
    ).toEqual({
      title: "get weather",
      toolSource: { key: "mcp:weather", name: "weather", kind: "integration" },
    });
  });

  it("formats internal t3-code integration source names as J3 Code", () => {
    expect(
      mcpToolPresentation({
        serverName: "t3-code",
        toolName: "tool_search",
      }),
    ).toEqual({
      title: "tool search",
      toolSource: { key: "mcp:t3-code", name: "J3 Code", kind: "integration" },
    });
  });
});
