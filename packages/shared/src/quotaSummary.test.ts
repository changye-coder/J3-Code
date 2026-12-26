import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  deriveCompactQuotaItems,
  evaluateProviderQuota,
  modelQuotaOverride,
  summarizeProviderQuota,
  windowLimitsModel,
} from "./quotaSummary.ts";

const nowMs = Date.parse("2026-12-13T12:00:00Z");
const hour = 60 * 60 * 1000;
const at = (offset: number) => DateTime.formatIso(DateTime.makeUnsafe(nowMs + offset));

const window = (
  usedPercent: number,
  patch: Partial<ServerProviderUsageWindow> = {},
): ServerProviderUsageWindow => ({
  id: "session",
  label: "Session",
  kind: "session",
  usedPercent,
  ...patch,
});

const provider = (
  id: string,
  usage?: number,
  patch: Partial<ServerProvider> = {},
): ServerProvider => ({
  instanceId: ProviderInstanceId.make(id),
  driver: ProviderDriverKind.make("codex"),
  enabled: true,
  installed: true,
  status: "ready",
  auth: { status: "authenticated" },
  version: "test",
  checkedAt: at(0),
  models: [{ slug: "model", name: "Model", isCustom: false, capabilities: null }],
  slashCommands: [],
  skills: [],
  ...(usage === undefined ? {} : { usageLimits: { checkedAt: at(0), windows: [window(usage)] } }),
  ...patch,
});

describe("quotaSummary", () => {
  it.each([
    [0, "healthy"],
    [54.6, "busy"],
    [79, "busy"],
    [80, "low"],
    [97, "low"],
    [98, "exhausted"],
  ] as const)("grades %s%% as %s", (usage, status) =>
    expect(summarizeProviderQuota({ provider: provider("a", usage), nowMs })).toEqual({
      status,
      maxUsedPercent: Math.round(usage),
    }),
  );

  it("handles PAYG profiles and unavailable limits", () => {
    const account = provider("a");
    expect(summarizeProviderQuota({ provider: account, nowMs })).toBeUndefined();
    expect(summarizeProviderQuota({ provider: account, nowMs, profileCostTier: "payg" })).toEqual({
      status: "payg",
    });
    expect(
      summarizeProviderQuota({ provider: provider("a", 99), nowMs, profileCostTier: "payg" })
        ?.status,
    ).toBe("exhausted");
  });

  it("handles stale, non-finite, and reset windows", () => {
    const report = (windows: readonly ServerProviderUsageWindow[], checkedAt: string) =>
      summarizeProviderQuota({
        provider: provider("a", undefined, { usageLimits: { checkedAt, windows } }),
        nowMs,
      });
    expect(report([window(NaN), window(40)], "invalid")).toEqual({
      status: "healthy",
      maxUsedPercent: 40,
      stale: true,
    });
    expect(report([window(100, { resetsAt: at(0) })], at(0))).toEqual({
      status: "healthy",
      maxUsedPercent: 0,
    });
    expect(report([window(20, { resetsAt: at(3 * hour) })], at(-hour / 2))?.resetsIn).toBe("3h");
    expect(report([window(20, { resetsAt: at(48 * hour) })], at(0))?.resetsIn).toBe("2d");
    const evaluation = evaluateProviderQuota({
      provider: provider("a", undefined, {
        usageLimits: { checkedAt: at(0), windows: [window(20, { resetsAt: at(2 * hour) })] },
      }),
      nowMs,
    });
    expect(evaluation.resetsAt).toBe(nowMs + 2 * hour);
  });

  it("reports scoped model overrides only when they differ", () => {
    const scoped = window(98, { modelIds: ["limited"] });
    const snapshot = provider("a", undefined, {
      usageLimits: { checkedAt: at(0), windows: [window(20), scoped] },
    });
    const base = { provider: snapshot, nowMs };
    const quota = summarizeProviderQuota(base);
    expect(quota).toEqual({ status: "healthy", maxUsedPercent: 20 });
    expect(modelQuotaOverride({ ...base, modelSlug: "limited", providerQuota: quota })).toEqual({
      status: "exhausted",
      maxUsedPercent: 98,
    });
    expect(
      modelQuotaOverride({ ...base, modelSlug: "other", providerQuota: quota }),
    ).toBeUndefined();
  });

  it("matches Claude scoped weekly windows to models", () => {
    expect(windowLimitsModel({ id: "seven_day_fable" }, "claude-fable-5")).toBe(true);
    expect(windowLimitsModel({ id: "seven_day_fable" }, "claude-sonnet-5")).toBe(false);
    expect(windowLimitsModel({ id: "seven_day_fable" }, null)).toBe(false);
    expect(windowLimitsModel({ id: "five_hour" }, null)).toBe(true);
  });

  it("derives compact quota items for participants and enabled quota windows", () => {
    const claude = provider("claude", 42, {
      displayName: "Work Claude",
      driver: ProviderDriverKind.make("claudeAgent"),
    });
    const codex = provider("codex", 15, { displayName: "Codex" });
    const disabled = provider("disabled", 90, { enabled: false });
    const cloud = provider("cloud", undefined, {
      displayName: "Cloud",
      usageLimits: { checkedAt: at(0), windows: [window(NaN)] },
    });
    const items = deriveCompactQuotaItems({
      providers: [claude, codex, disabled, cloud],
      participatingInstanceIds: [ProviderInstanceId.make("disabled")],
      nowMs,
    });
    expect(items).toEqual([
      {
        providerInstanceId: ProviderInstanceId.make("disabled"),
        displayName: "Codex",
        status: "low",
        usedPercent: 90,
        remainingPercent: 10,
        resetsIn: null,
        stale: false,
      },
      {
        providerInstanceId: ProviderInstanceId.make("codex"),
        displayName: "Codex",
        status: "healthy",
        usedPercent: 15,
        remainingPercent: 85,
        resetsIn: null,
        stale: false,
      },
      {
        providerInstanceId: ProviderInstanceId.make("claude"),
        displayName: "Work Claude",
        status: "healthy",
        usedPercent: 42,
        remainingPercent: 58,
        resetsIn: null,
        stale: false,
      },
    ]);
  });

  it("applies participating model profiles and slug scoping in compact items", () => {
    const metered = provider("metered", undefined, {
      displayName: "Metered",
      usageLimits: {
        checkedAt: at(0),
        windows: [window(10), window(100, { modelIds: ["scoped"] })],
      },
    });
    const items = deriveCompactQuotaItems({
      providers: [metered],
      participatingInstanceIds: new Set([metered.instanceId]),
      participatingModelSlugs: new Map([[metered.instanceId, "scoped"]]),
      modelProfiles: {},
      nowMs,
    });
    expect(items).toHaveLength(1);
    expect(items[0]?.status).toBe("exhausted");
    expect(items[0]?.remainingPercent).toBe(0);
  });

  it("canonicalizes model aliases before profile lookup", () => {
    const aliased = provider("aliased", undefined, {
      displayName: "Aliased",
      models: [
        {
          slug: "gemini-2.5-pro",
          name: "Gemini",
          isCustom: false,
          capabilities: null,
          aliases: ["Gemini Pro"],
        },
      ],
    });
    const items = deriveCompactQuotaItems({
      providers: [aliased],
      participatingInstanceIds: [aliased.instanceId],
      participatingModelSlugs: new Map([[aliased.instanceId, "Gemini Pro"]]),
      modelProfiles: {
        "gemini-2.5-pro": {
          tier: "balanced",
          costTier: "payg",
          strengths: [],
          updatedAt: at(0),
        },
      },
      nowMs,
    });
    expect(items).toEqual([
      {
        providerInstanceId: aliased.instanceId,
        displayName: "Aliased",
        status: "payg",
        usedPercent: null,
        remainingPercent: null,
        resetsIn: null,
        stale: false,
      },
    ]);
  });

  it("selects the tightest participating model and falls back to provider-level quota", () => {
    const multi = provider("multi", undefined, {
      displayName: "Multi",
      models: [
        { slug: "model-a", name: "Model A", isCustom: false, capabilities: null },
        {
          slug: "model-b",
          name: "Model B",
          isCustom: false,
          capabilities: null,
          aliases: ["Model B"],
        },
      ],
      usageLimits: {
        checkedAt: at(0),
        windows: [
          window(30, { modelIds: ["model-a"], resetsAt: at(5 * hour) }),
          window(90, { modelIds: ["model-b"], resetsAt: at(2 * hour) }),
        ],
      },
    });
    const tightest = deriveCompactQuotaItems({
      providers: [multi],
      participatingInstanceIds: [multi.instanceId],
      participatingModelSlugs: new Map([[multi.instanceId, ["model-a", "Model B"]]]),
      nowMs,
    });
    expect(tightest).toHaveLength(1);
    expect(tightest[0]).toMatchObject({
      status: "low",
      usedPercent: 90,
      remainingPercent: 10,
      resetsIn: "2h",
    });

    const fallback = provider("fallback", undefined, {
      displayName: "Fallback",
      models: [{ slug: "model-c", name: "Model C", isCustom: false, capabilities: null }],
      usageLimits: {
        checkedAt: at(0),
        windows: [window(60, { modelIds: ["other"] })],
      },
    });
    const fallbackItems = deriveCompactQuotaItems({
      providers: [fallback],
      participatingInstanceIds: [fallback.instanceId],
      participatingModelSlugs: new Map([[fallback.instanceId, new Set(["model-c"])]]),
      nowMs,
    });
    expect(fallbackItems).toHaveLength(1);
    expect(fallbackItems[0]).toMatchObject({ status: "busy", usedPercent: 60 });
  });
});
