import {
  type CollaborationModelProfile,
  type CollaborationModelProfiles,
  type CollaborationQuotaRouting,
  type OrchestratorMcpDelegateTaskInput,
  type OrchestratorMcpQuotaStatus,
  type OrchestratorMcpQuotaSummary,
  type ServerProvider,
  type ServerProviderUsageWindow,
  isProviderAvailable,
  resolveCollaborationModelProfile,
} from "@t3tools/contracts";
import { windowLimitsModel } from "../provider/claudeUsageLimits.ts";

const HOUR_MS = 60 * 60 * 1000;

function isScoped(provider: ServerProvider, window: ServerProviderUsageWindow) {
  return (
    window.modelIds !== undefined ||
    window.providerIds !== undefined ||
    (provider.driver === "claudeAgent" && !windowLimitsModel(window, null)) ||
    (provider.driver === "antigravity" && /^(gemini|3p)-/.test(window.id)) ||
    (provider.driver === "opencode" && window.id.startsWith("go_"))
  );
}

function appliesToModel(provider: ServerProvider, window: ServerProviderUsageWindow, slug: string) {
  if (
    window.modelIds?.includes(slug) === false ||
    window.providerIds?.includes(slug.split("/")[0] ?? "") === false
  )
    return false;
  if (window.modelIds !== undefined) return true;
  if (provider.driver === "claudeAgent") return windowLimitsModel(window, slug);
  if (provider.driver === "antigravity") {
    const pool = window.id.match(/^(gemini|3p)-/)?.[1];
    const family = slug.match(/^(gemini|claude|gpt)-/)?.[1];
    return (
      pool === undefined || (family !== undefined && (pool === "gemini") === (family === "gemini"))
    );
  }
  return (
    provider.driver !== "opencode" ||
    !window.id.startsWith("go_") ||
    slug.startsWith("opencode-go/")
  );
}

function resetLabel(milliseconds: number) {
  const hours = Math.ceil(milliseconds / HOUR_MS);
  return milliseconds < HOUR_MS
    ? "<1h"
    : milliseconds < 48 * HOUR_MS
      ? `${hours}h`
      : `${Math.ceil(hours / 24)}d`;
}

interface QuotaInput {
  readonly provider: ServerProvider;
  readonly modelSlug?: string | undefined;
  readonly profileCostTier?: CollaborationModelProfile["costTier"] | undefined;
  readonly nowMs: number;
}

function providerQuota({ provider, modelSlug, profileCostTier, nowMs }: QuotaInput): {
  readonly summary: OrchestratorMcpQuotaSummary | undefined;
  readonly resetsAt: number;
} {
  const limits = provider.usageLimits;
  const slug =
    modelSlug === undefined
      ? undefined
      : (provider.models.find(
          (model) => model.slug === modelSlug || model.aliases?.includes(modelSlug),
        )?.slug ?? modelSlug);
  const reported =
    limits === undefined || limits.needsUsageAccess || limits.unavailable ? [] : limits.windows;
  // Codex spends these credits only beyond its subscription allowance.
  const windows =
    provider.driver === "codex" &&
    reported.some((window) => window.id === "primary" || window.id === "secondary")
      ? reported.filter((window) => window.id !== "individual")
      : reported;
  const unscoped = windows.filter((window) => !isScoped(provider, window));
  const applicable =
    slug === undefined
      ? unscoped.length > 0
        ? unscoped
        : windows.filter(
            (window) => window.modelIds?.length !== 0 && window.providerIds?.length !== 0,
          )
      : windows.filter((window) => appliesToModel(provider, window, slug));
  let tightest: { readonly used: number; readonly resetsAt: number } | undefined;
  let hasResetWindow = false;
  for (const window of applicable) {
    if (!Number.isFinite(window.usedPercent)) continue;
    const reset = window.resetsAt === undefined ? NaN : Date.parse(window.resetsAt);
    if (reset <= nowMs) {
      hasResetWindow = true;
      continue;
    }
    const used = Math.min(100, Math.max(0, Math.round(window.usedPercent)));
    const resetsAt = Number.isFinite(reset) ? reset : Infinity;
    if (
      tightest === undefined ||
      used > tightest.used ||
      (used === tightest.used && resetsAt < tightest.resetsAt)
    ) {
      tightest = { used, resetsAt };
    }
  }
  if (tightest === undefined && profileCostTier === "payg")
    return { summary: { status: "payg" }, resetsAt: Infinity };
  if (tightest === undefined && !hasResetWindow) {
    return { summary: undefined, resetsAt: Infinity };
  }
  const checkedAtMs = Date.parse(limits?.checkedAt ?? "");
  const stale = !Number.isFinite(checkedAtMs) || nowMs - checkedAtMs > HOUR_MS / 2;
  const { used, resetsAt } = tightest ?? { used: 0, resetsAt: Infinity };
  const status = used >= 98 ? "exhausted" : used >= 80 ? "low" : used >= 55 ? "busy" : "healthy";
  return {
    summary: {
      status,
      maxUsedPercent: used,
      ...(Number.isFinite(resetsAt) ? { resetsIn: resetLabel(resetsAt - nowMs) } : {}),
      ...(stale ? { stale: true } : {}),
    },
    resetsAt,
  };
}

export function summarizeProviderQuota(input: QuotaInput) {
  return providerQuota(input).summary;
}

export function modelQuotaOverride(
  input: QuotaInput & {
    readonly modelSlug: string;
    readonly providerQuota: OrchestratorMcpQuotaSummary | undefined;
  },
) {
  if (
    input.profileCostTier !== "payg" &&
    !input.provider.usageLimits?.windows.some(
      (window) =>
        isScoped(input.provider, window) && appliesToModel(input.provider, window, input.modelSlug),
    )
  )
    return undefined;
  const quota = summarizeProviderQuota(input);
  const base = input.providerQuota;
  return quota?.status === base?.status &&
    quota?.maxUsedPercent === base?.maxUsedPercent &&
    quota?.resetsIn === base?.resetsIn &&
    quota?.stale === base?.stale
    ? undefined
    : quota;
}

const STATUS_RANK: Readonly<Record<OrchestratorMcpQuotaStatus, number>> = {
  healthy: 0,
  payg: 1,
  busy: 2,
  low: 3,
  unknown: 4,
  exhausted: 5,
};

type RoutingQuota = ReturnType<typeof providerQuota>;

function compareQuota(left: RoutingQuota, right: RoutingQuota) {
  return (
    STATUS_RANK[left.summary?.status ?? "unknown"] -
      STATUS_RANK[right.summary?.status ?? "unknown"] ||
    (left.summary?.maxUsedPercent ?? 100) - (right.summary?.maxUsedPercent ?? 100) ||
    (left.resetsAt === right.resetsAt ? 0 : left.resetsAt - right.resetsAt)
  );
}

function isOperational(provider: ServerProvider) {
  return (
    provider.enabled &&
    provider.installed &&
    isProviderAvailable(provider) &&
    provider.status !== "disabled" &&
    provider.status !== "error" &&
    provider.auth.status !== "unauthenticated"
  );
}

export function resolveBalancedProviderInstance(input: {
  readonly original: ServerProvider;
  readonly modelSlug: string;
  readonly providers: readonly ServerProvider[];
  readonly profiles: CollaborationModelProfiles;
  readonly nowMs: number;
  readonly quotaRouting: CollaborationQuotaRouting;
  readonly delegation: Pick<OrchestratorMcpDelegateTaskInput, "workerThreadId" | "target">;
  readonly defaultWorkerSelected: boolean;
  readonly isRetryOfAcceptedDelegation: boolean;
  readonly enabledForProject: (provider: ServerProvider) => boolean;
  readonly canRunChildTask: (provider: ServerProvider) => boolean;
}) {
  const { original, modelSlug, delegation } = input;
  const requestedInstanceId = delegation.target?.providerInstanceId;
  if (
    input.quotaRouting === "off" ||
    delegation.workerThreadId !== undefined ||
    delegation.target?.environmentId !== undefined ||
    input.isRetryOfAcceptedDelegation ||
    (requestedInstanceId !== undefined &&
      (!original.enabled ||
        original.status === "disabled" ||
        !input.enabledForProject(original))) ||
    (!input.defaultWorkerSelected &&
      delegation.target?.model === undefined &&
      requestedInstanceId === undefined)
  )
    return original;

  const quotaFor = (provider: ServerProvider) =>
    providerQuota({
      provider,
      modelSlug,
      profileCostTier: resolveCollaborationModelProfile(
        input.profiles,
        provider.instanceId,
        modelSlug,
      )?.costTier,
      nowMs: input.nowMs,
    });
  const originalQuota = quotaFor(original);
  const originalAvailable =
    isOperational(original) && input.enabledForProject(original) && input.canRunChildTask(original);
  if (
    requestedInstanceId !== undefined &&
    originalAvailable &&
    originalQuota.summary?.status !== "exhausted"
  )
    return original;

  const advertisesModel = (provider: ServerProvider) =>
    provider.models.some((model) => model.slug === modelSlug);
  let best = original;
  let bestQuota = originalAvailable && advertisesModel(original) ? originalQuota : undefined;
  for (const provider of input.providers) {
    if (
      provider.instanceId === original.instanceId ||
      provider.driver !== original.driver ||
      !advertisesModel(provider) ||
      !isOperational(provider) ||
      (provider.auth.status !== "authenticated" && provider.status !== "ready") ||
      !input.enabledForProject(provider) ||
      !input.canRunChildTask(provider)
    )
      continue;
    const quota = quotaFor(provider);
    if (quota.summary?.status === "exhausted") continue;
    if (bestQuota === undefined || compareQuota(quota, bestQuota) < 0) {
      best = provider;
      bestQuota = quota;
    }
  }
  return best;
}
