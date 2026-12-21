import { describe, expect, it } from "vite-plus/test";

import { filterBotEffortOptionSelection, isBotEffortOptionKey } from "./botOptionGuard";

describe("botOptionGuard", () => {
  it("matches the server Bot effort option rule", () => {
    for (const key of [
      "effort",
      "reasoningEffort",
      "reasoning_effort",
      "reasoning-effort",
      "thoughtLevel",
      "thought_level",
      "thinking",
      "thinkingLevel",
      "thinking_effort",
      "thinkingBudget",
      "thinking_tokens",
      "thinking-mode",
    ]) {
      expect(isBotEffortOptionKey(key), key).toBe(true);
    }
    for (const key of ["serviceTier", "fastMode", "ultracode", "agent", "variant", "temperature"]) {
      expect(isBotEffortOptionKey(key), key).toBe(false);
    }
  });

  it("merges only effort overrides while preserving baseline non-effort values", () => {
    const merged = filterBotEffortOptionSelection(
      [
        { id: "serviceTier", value: "default" },
        { id: "reasoningEffort", value: "low" },
      ],
      [
        { id: "serviceTier", value: "priority" },
        { id: "fastMode", value: true },
        { id: "reasoningEffort", value: "high" },
      ],
    );
    expect(merged).toEqual([
      { id: "serviceTier", value: "default" },
      { id: "reasoningEffort", value: "high" },
    ]);
  });
});
