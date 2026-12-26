import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import {
  modelQuotaOverride,
  resolveBalancedProviderInstance,
  summarizeProviderQuota,
} from "./quotaRouting.ts";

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

describe("summarizeProviderQuota", () => {
  it.each([
    [0, "healthy"],
    [54, "healthy"],
    [54.6, "busy"],
    [79, "busy"],
    [80, "low"],
    [97, "low"],
    [98, "exhausted"],
  ] as const)("classifies %s%% as %s", (usage, status) =>
    expect(summarizeProviderQuota({ provider: provider("a", usage), nowMs })).toEqual({
      status,
      maxUsedPercent: Math.round(usage),
    }),
  );

  it("omits unavailable data except for models with a PAYG profile", () => {
    const account = provider("a");
    for (const usageLimits of [
      undefined,
      { checkedAt: at(0), windows: [window(100)], needsUsageAccess: true },
      { checkedAt: at(0), windows: [], unavailable: { reason: "unsupported" } },
      { checkedAt: at(0), windows: [], unavailable: { reason: "probeFailed" } },
      { checkedAt: at(0), windows: [] },
    ] as const) {
      const snapshot = usageLimits === undefined ? account : { ...account, usageLimits };
      expect(summarizeProviderQuota({ provider: snapshot, nowMs })).toBeUndefined();
      expect(
        summarizeProviderQuota({ provider: snapshot, nowMs, profileCostTier: "payg" }),
      ).toEqual({ status: "payg" });
    }
    expect(
      summarizeProviderQuota({ provider: provider("a", 99), nowMs, profileCostTier: "payg" })
        ?.status,
    ).toBe("exhausted");
  });

  it("ignores reset windows and reports the tightest active window and age", () => {
    const report = (windows: readonly ServerProviderUsageWindow[], checkedAt = at(-hour)) =>
      summarizeProviderQuota({
        provider: provider("a", undefined, { usageLimits: { checkedAt, windows } }),
        nowMs,
      });
    const expired = [window(100, { resetsAt: at(0) }), window(100, { resetsAt: at(-1) })];
    expect(report(expired)).toEqual({ status: "healthy", maxUsedPercent: 0, stale: true });
    expect(
      report([
        ...expired,
        window(60, { resetsAt: at(hour / 2) }),
        window(20, { resetsAt: at(2 * hour) }),
      ]),
    ).toEqual({ status: "busy", maxUsedPercent: 60, resetsIn: "<1h", stale: true });
    expect(report([window(20, { resetsAt: at(3 * hour) })], at(-hour / 2))).toEqual({
      status: "healthy",
      maxUsedPercent: 20,
      resetsIn: "3h",
    });
    expect(report([window(20, { resetsAt: at(48 * hour) })])?.resetsIn).toBe("2d");
  });

  it("omits invalid percentages and marks quota of unknown age stale", () => {
    const summarize = (windows: readonly ServerProviderUsageWindow[]) =>
      summarizeProviderQuota({
        provider: provider("a", undefined, { usageLimits: { checkedAt: "invalid", windows } }),
        nowMs,
      });
    expect(summarize([window(NaN), window(Infinity, { resetsAt: at(-1) })])).toBeUndefined();
    expect(summarize([window(NaN), window(40)])).toEqual({
      status: "healthy",
      maxUsedPercent: 40,
      stale: true,
    });
    expect(summarize([window(NaN), window(100, { resetsAt: at(-1) })])).toEqual({
      status: "healthy",
      maxUsedPercent: 0,
      stale: true,
    });
  });

  it("uses Codex plan quota ahead of its supplemental credit limit", () => {
    const credits = window(100, { id: "individual", kind: "monthly" });
    const summarize = (windows: readonly ServerProviderUsageWindow[]) =>
      summarizeProviderQuota({
        provider: provider("a", undefined, { usageLimits: { checkedAt: at(0), windows } }),
        nowMs,
        modelSlug: "model",
      });
    expect(summarize([window(40, { id: "primary" }), credits])).toEqual({
      status: "healthy",
      maxUsedPercent: 40,
    });
    expect(summarize([credits])?.status).toBe("exhausted");
  });

  it("emits only different scoped overrides and falls back to scoped windows for scoped-only providers", () => {
    const scoped = window(98, { modelIds: ["limited"] });
    const snapshot = provider("a", undefined, {
      usageLimits: {
        checkedAt: at(0),
        windows: [
          window(20),
          scoped,
          window(10, { modelIds: ["shared"] }),
          window(100, { modelIds: [] }),
        ],
      },
    });
    const base = { provider: snapshot, nowMs };
    const quota = summarizeProviderQuota(base);
    expect(quota).toEqual({ status: "healthy", maxUsedPercent: 20 });
    const override = (modelSlug: string) =>
      modelQuotaOverride({ ...base, modelSlug, providerQuota: quota });
    expect(override("limited")).toEqual({ status: "exhausted", maxUsedPercent: 98 });
    expect(override("shared")).toBeUndefined();
    expect(override("other")).toBeUndefined();

    const scopedOnly = provider("a", undefined, {
      usageLimits: { checkedAt: at(0), windows: [scoped] },
    });
    const scopedQuota = summarizeProviderQuota({ provider: scopedOnly, nowMs });
    expect(scopedQuota).toEqual({ status: "exhausted", maxUsedPercent: 98 });
    expect(
      modelQuotaOverride({
        provider: scopedOnly,
        nowMs,
        modelSlug: "metered",
        profileCostTier: "payg",
        providerQuota: scopedQuota,
      }),
    ).toEqual({ status: "payg" });
  });

  it.each([
    { driver: "antigravity", windowId: "3p-weekly", limited: "gpt-worker", other: "gemini-worker" },
    {
      driver: "claudeAgent",
      windowId: "seven_day_fable",
      limited: "claude-fable-5",
      other: "claude-sonnet-5",
    },
    {
      driver: "opencode",
      windowId: "go_weekly",
      limited: "opencode-go/worker",
      other: "opencode/worker",
    },
  ])("handles $driver's legacy scoped windows", ({ driver, windowId, limited, other }) => {
    const snapshot = provider("a", undefined, {
      driver: ProviderDriverKind.make(driver),
      usageLimits: { checkedAt: at(0), windows: [window(10), window(100, { id: windowId })] },
    });
    const input = { provider: snapshot, nowMs };
    expect(summarizeProviderQuota({ ...input, modelSlug: limited })?.status).toBe("exhausted");
    expect(summarizeProviderQuota({ ...input, modelSlug: other })?.status).toBe("healthy");
  });
});

describe("resolveBalancedProviderInstance", () => {
  const resolve = (
    original: ServerProvider,
    siblings: readonly ServerProvider[],
    overrides: Partial<Parameters<typeof resolveBalancedProviderInstance>[0]> = {},
  ) =>
    resolveBalancedProviderInstance({
      original,
      providers: [...siblings, original],
      modelSlug: "model",
      profiles: {},
      nowMs,
      quotaRouting: "balanced",
      delegation: {},
      isRetryOfAcceptedDelegation: false,
      defaultWorkerSelected: true,
      enabledForProject: () => true,
      canRunChildTask: (candidate) =>
        candidate.enabled &&
        candidate.status !== "error" &&
        candidate.auth.status !== "unauthenticated",
      ...overrides,
    });

  it("ranks healthy, busy, low, and unknown in that order", () => {
    const ordered = [
      provider("healthy", 30),
      provider("busy", 60),
      provider("low", 85),
      provider("unknown"),
    ];
    const original = provider("a", 99);
    for (const [index, best] of ordered.entries()) {
      expect(
        resolve(original, [provider("exhausted", 99), ...ordered.slice(index).reverse()]),
      ).toBe(best);
    }
  });

  it("ranks PAYG above busy and below healthy", () => {
    const payg = provider("metered");
    const profiles = {
      "metered:model": { tier: "fast", costTier: "payg", strengths: [], updatedAt: at(0) },
    } as const;
    const busy = provider("busy", 60);
    const healthy = provider("healthy", 50);
    expect(resolve(busy, [payg], { profiles })).toBe(payg);
    expect(resolve(busy, [healthy, payg], { profiles })).toBe(healthy);
  });

  it("breaks ties by usage, exact reset time, the original target, and stable sibling order", () => {
    const timed = (id: string, usage: number, offset: number) =>
      provider(id, undefined, {
        usageLimits: { checkedAt: at(0), windows: [window(usage, { resetsAt: at(offset) })] },
      });
    const original = timed("a", 62, 1);
    const earlier = timed("b", 60, 2);
    const later = timed("c", 60, 3);
    const equal = timed("d", 60, 2);
    expect(resolve(original, [later, earlier, equal])).toBe(earlier);
    expect(resolve(original, [later, equal, earlier])).toBe(equal);
    expect(resolve(earlier, [equal, later])).toBe(earlier);
  });

  it("balances an unpinned model and falls back from an exhausted or unavailable pinned instance", () => {
    const original = provider("a", 80);
    const healthy = provider("b", 10);
    for (const target of [{ driverKind: original.driver, model: "model" }, { model: "model" }]) {
      expect(
        resolve(original, [healthy], { delegation: { target }, defaultWorkerSelected: false }),
      ).toBe(healthy);
    }
    const pinned = {
      delegation: { target: { providerInstanceId: original.instanceId } },
      defaultWorkerSelected: false,
    };
    expect(resolve(original, [healthy], pinned)).toBe(original);
    expect(resolve(provider("a", 99), [healthy], pinned)).toBe(healthy);
    expect(
      resolve(provider("a", undefined, { auth: { status: "unauthenticated" } }), [healthy], pinned),
    ).toBe(healthy);
    expect(
      resolve(original, [healthy], {
        delegation: { target: { driverKind: original.driver } },
        defaultWorkerSelected: false,
      }),
    ).toBe(original);
  });

  it("treats a scoped exhaustion as a reason to reroute only the affected model", () => {
    const original = provider("a", undefined, {
      usageLimits: {
        checkedAt: at(0),
        windows: [window(10), window(98, { modelIds: ["model"] })],
      },
    });
    const healthy = provider("b", 15);
    const settings = { delegation: { target: { providerInstanceId: original.instanceId } } };
    expect(resolve(original, [healthy], settings)).toBe(healthy);
    expect(resolve(original, [healthy], { ...settings, modelSlug: "other" })).toBe(original);
  });

  it("keeps a resumed, cross-environment, disabled-routing, or accepted delegation pinned", () => {
    const original = provider("a", 100);
    const healthy = provider("b", 10);
    for (const overrides of [
      { delegation: { workerThreadId: ThreadId.make("worker") } },
      { delegation: { target: { environmentId: EnvironmentId.make("remote") } } },
      { quotaRouting: "off" },
      { isRetryOfAcceptedDelegation: true },
    ] as const) {
      expect(resolve(original, [healthy], overrides)).toBe(original);
    }
  });

  it("keeps an explicitly requested exhausted instance that is disabled", () => {
    const original = provider("a", 100);
    const siblings = [provider("b", 5)];
    const delegation = { target: { providerInstanceId: original.instanceId } };
    for (const disabled of [
      { ...original, enabled: false },
      { ...original, status: "disabled" as const },
    ]) {
      expect(resolve(disabled, siblings, { delegation })).toBe(disabled);
    }
    expect(
      resolve(original, siblings, {
        delegation,
        enabledForProject: (candidate) => candidate !== original,
      }),
    ).toBe(original);
  });

  it("allows a ready ACP sibling with unknown auth status", () => {
    const driver = ProviderDriverKind.make("acpRegistry");
    const original = provider("a", 100, { driver });
    const ready = provider("b", 10, { driver, auth: { status: "unknown" } });
    const unprobed = provider("c", 0, { driver, status: "warning", auth: { status: "unknown" } });
    expect(resolve(original, [unprobed, ready])).toBe(ready);
  });

  it("keeps the original without an eligible healthier sibling for that exact model and driver", () => {
    const original = provider("a", 98);
    expect(
      resolve(original, [
        provider("b", 1, { driver: ProviderDriverKind.make("claudeAgent") }),
        provider("c", 1, {
          models: [{ ...original.models[0]!, slug: "other", aliases: ["model"] }],
        }),
        provider("d", 1, { enabled: false }),
        provider("e", 1, { status: "error" }),
        provider("f", 1, { status: "warning", auth: { status: "unknown" } }),
        provider("g", 100),
      ]),
    ).toBe(original);
    expect(resolve(provider("a", 55), [provider("b", 60)])?.instanceId).toBe(original.instanceId);
  });
});
