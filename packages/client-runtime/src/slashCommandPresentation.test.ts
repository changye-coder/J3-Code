import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { USAGE_LIMITS_COMMAND } from "@t3tools/shared/usageLimits";
import { mSource, type M } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import {
  collectReservedSlashCommandNames,
  compareProviderSlashCommands,
  resolveProviderSlashCommandPresentation,
  scoreEnglishSlashCommandQuery,
} from "./slashCommandPresentation.ts";

const CODEX = ProviderDriverKind.make("codex");
const CLAUDE = ProviderDriverKind.make("claudeAgent");
const ANTIGRAVITY = ProviderDriverKind.make("antigravity");
const CUSTOM_ACP = ProviderDriverKind.make("customAcp");

describe("resolveProviderSlashCommandPresentation", () => {
  it("localizes verified built-in and common provider commands", () => {
    const localizedResolver: M = ((message: Parameters<M>[0]) => {
      const text = mSource(message);
      if (text === "Summarize the conversation and reduce context usage") return "压缩上下文";
      if (text === "Set a goal the agent keeps working toward until it is done")
        return "设置长期目标";
      if (text === "Show this provider's usage limits") return "查看用量额度";
      return text;
    }) as M;

    const compact = resolveProviderSlashCommandPresentation(
      {
        name: "compact",
        description: "Summarize the conversation and reduce context usage",
      },
      { driver: CODEX, providerDisplayName: "Codex", resolve: localizedResolver },
    );
    expect(compact.sourceKind).toBe("provider");
    expect(compact.isLocalized).toBe(true);
    expect(compact.description).toBe("压缩上下文");

    const goal = resolveProviderSlashCommandPresentation(
      {
        name: "goal",
        description: "Set a goal Codex keeps working toward until it is done",
      },
      { driver: CODEX, providerDisplayName: "Codex", resolve: localizedResolver },
    );
    expect(goal.isLocalized).toBe(true);
    expect(goal.description).toBe("设置长期目标");

    const usageLimits = resolveProviderSlashCommandPresentation(USAGE_LIMITS_COMMAND, {
      driver: ANTIGRAVITY,
      providerDisplayName: "Antigravity",
      resolve: localizedResolver,
    });
    expect(usageLimits.sourceKind).toBe("builtin");
    expect(usageLimits.isLocalized).toBe(true);
    expect(usageLimits.description).toBe("查看用量额度");
    expect(usageLimits.aliases).toContain("usage");
  });

  it("never misattributes unknown or semantically mismatched commands", () => {
    const unknown = resolveProviderSlashCommandPresentation(
      { name: "deploy-staging", description: "Deploy the current branch to staging" },
      { driver: CLAUDE },
    );
    expect(unknown.isLocalized).toBe(false);
    expect(unknown.description).toBe("Deploy the current branch to staging");

    // Same name as a known command, but coming from an unverified driver or different purpose.
    const customReview = resolveProviderSlashCommandPresentation(
      { name: "review", description: "Trigger Jenkins nightly build pipeline" },
      { driver: CLAUDE },
    );
    expect(customReview.isLocalized).toBe(false);
    expect(customReview.description).toBe("Trigger Jenkins nightly build pipeline");

    const unknownDriverGoal = resolveProviderSlashCommandPresentation(
      { name: "goal", description: "Custom MCP goal tracker" },
      { driver: CUSTOM_ACP },
    );
    expect(unknownDriverGoal.isLocalized).toBe(false);
    expect(unknownDriverGoal.description).toBe("Custom MCP goal tracker");
  });
});

describe("scoreEnglishSlashCommandQuery", () => {
  it("matches English command names and aliases only, never Chinese descriptions", () => {
    expect(scoreEnglishSlashCommandQuery({ name: "compact", query: "comp" })).not.toBeNull();
    expect(
      scoreEnglishSlashCommandQuery({
        name: "usage-limits",
        aliases: ["usage"],
        query: "usage",
      }),
    ).not.toBeNull();
    expect(
      scoreEnglishSlashCommandQuery({ name: "side", aliases: ["btw"], query: "btw" }),
    ).not.toBeNull();

    // Non-ASCII / Chinese queries must not match slash command names.
    expect(scoreEnglishSlashCommandQuery({ name: "compact", query: "压缩" })).toBeNull();
    expect(scoreEnglishSlashCommandQuery({ name: "review", query: "审查" })).toBeNull();
  });
});

describe("compareProviderSlashCommands & collectReservedSlashCommandNames", () => {
  it("keeps deterministic ordering with core commands first", () => {
    const sorted = [
      { name: "zeta" },
      { name: "goal" },
      { name: "alpha" },
      { name: "compact" },
      { name: "usage-limits" },
    ].sort(compareProviderSlashCommands);

    expect(sorted.map((item) => item.name)).toEqual([
      "usage-limits",
      "compact",
      "goal",
      "alpha",
      "zeta",
    ]);
  });

  it("collects built-in, alias, and active provider names as reserved", () => {
    const reserved = collectReservedSlashCommandNames([{ name: "Compact" }, { name: "goal" }]);
    expect(reserved.has("model")).toBe(true);
    expect(reserved.has("side")).toBe(true);
    expect(reserved.has("btw")).toBe(true);
    expect(reserved.has("clear")).toBe(true);
    expect(reserved.has("usage-limits")).toBe(true);
    expect(reserved.has("usage")).toBe(true);
    expect(reserved.has("compact")).toBe(true);
    expect(reserved.has("goal")).toBe(true);
  });
});
