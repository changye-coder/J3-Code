import {
  PROVIDER_DISPLAY_NAMES,
  resolveCollaborationModelProfile,
  type CollaborationModelProfile,
  type CollaborationModelProfiles,
  type OrchestratorMcpQuotaStatus,
  type OrchestratorMcpQuotaSummary,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageWindow,
} from "@t3tools/contracts";

const HOUR_MS = 60 * 60 * 1000;
const SCOPED_WINDOW_PREFIX = "seven_day_";
const scopeToken = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "_");

/** A model-scoped weekly allowance blocks only its own model; an unknown model is not blocked. */
export function windowLimitsModel(
  window: Pick<ServerProviderUsageWindow, "id">,
  model: string | null,
): boolean {
  if (!window.id.startsWith(SCOPED_WINDOW_PREFIX)) return true;
  return model !== null && scopeToken(model).includes(window.id.slice(SCOPED_WINDOW_PREFIX.length));
}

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

export interface ProviderQuotaInput {
  readonly provider: ServerProvider;
  readonly modelSlug?: string | undefined;
  readonly profileCostTier?: CollaborationModelProfile["costTier"] | undefined;
  readonly nowMs: number;
}

export interface ProviderQuotaEvaluation {
  readonly summary: OrchestratorMcpQuotaSummary | undefined;
  readonly resetsAt: number;
}

export function evaluateProviderQuota(input: ProviderQuotaInput): ProviderQuotaEvaluation {
  const { provider, modelSlug, profileCostTier, nowMs } = input;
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

export function summarizeProviderQuota(
  input: ProviderQuotaInput,
): OrchestratorMcpQuotaSummary | undefined {
  return evaluateProviderQuota(input).summary;
}

export function modelQuotaOverride(
  input: ProviderQuotaInput & {
    readonly modelSlug: string;
    readonly providerQuota: OrchestratorMcpQuotaSummary | undefined;
  },
): OrchestratorMcpQuotaSummary | undefined {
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

export interface CompactQuotaItem {
  readonly providerInstanceId: ProviderInstanceId;
  readonly displayName: string;
  readonly status: OrchestratorMcpQuotaStatus;
  readonly usedPercent: number | null;
  readonly remainingPercent: number | null;
  readonly resetsIn: string | null;
  readonly stale: boolean;
}

export interface CompactQuotaItemInput {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly participatingInstanceIds?:
    | ReadonlySet<ProviderInstanceId>
    | ReadonlyArray<ProviderInstanceId>
    | undefined;
  readonly participatingModelSlugs?: ReadonlyMap<ProviderInstanceId, string> | undefined;
  readonly modelProfiles?: CollaborationModelProfiles | undefined;
  readonly nowMs: number;
}

const COMPACT_STATUS_ORDER: Readonly<Record<OrchestratorMcpQuotaStatus, number>> = {
  exhausted: 0,
  low: 1,
  busy: 2,
  healthy: 3,
  payg: 4,
  unknown: 5,
};

function compactProviderDisplayName(provider: ServerProvider): string {
  const trimmed = provider.displayName?.trim();
  if (trimmed && trimmed.length > 0) return trimmed;
  return PROVIDER_DISPLAY_NAMES[provider.driver] ?? provider.driver;
}

export function deriveCompactQuotaItems(
  input: CompactQuotaItemInput,
): ReadonlyArray<CompactQuotaItem> {
  const participating =
    input.participatingInstanceIds === undefined
      ? undefined
      : input.participatingInstanceIds instanceof Set
        ? input.participatingInstanceIds
        : new Set(input.participatingInstanceIds);
  const seen = new Set<ProviderInstanceId>();
  const items: CompactQuotaItem[] = [];
  for (const provider of input.providers) {
    if (seen.has(provider.instanceId)) continue;
    seen.add(provider.instanceId);
    const isParticipating = participating?.has(provider.instanceId) === true;
    const limits = provider.usageLimits;
    const hasSubscriptionWindows =
      limits !== undefined &&
      !limits.needsUsageAccess &&
      !limits.unavailable &&
      limits.windows.length > 0;
    if (!isParticipating && !(provider.enabled && hasSubscriptionWindows)) continue;
    const modelSlug = input.participatingModelSlugs?.get(provider.instanceId);
    const profile =
      modelSlug !== undefined && input.modelProfiles !== undefined
        ? resolveCollaborationModelProfile(input.modelProfiles, provider.instanceId, modelSlug)
        : undefined;
    const summary = evaluateProviderQuota({
      provider,
      ...(modelSlug === undefined ? {} : { modelSlug }),
      ...(profile === undefined ? {} : { profileCostTier: profile.costTier }),
      nowMs: input.nowMs,
    }).summary;
    if (summary === undefined) continue;
    const usedPercent = summary.maxUsedPercent ?? null;
    items.push({
      providerInstanceId: provider.instanceId,
      displayName: compactProviderDisplayName(provider),
      status: summary.status,
      usedPercent,
      remainingPercent: usedPercent === null ? null : 100 - usedPercent,
      resetsIn: summary.resetsIn ?? null,
      stale: summary.stale === true,
    });
  }
  return items.sort(
    (left, right) =>
      COMPACT_STATUS_ORDER[left.status] - COMPACT_STATUS_ORDER[right.status] ||
      left.displayName.localeCompare(right.displayName) ||
      left.providerInstanceId.localeCompare(right.providerInstanceId),
  );
}
