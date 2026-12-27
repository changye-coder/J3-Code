import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import type { OrchestratorMcpQuotaStatus, OrchestratorMcpQuotaSummary } from "@t3tools/contracts/orchestratorMcp";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import { resolveCollaborationModelProfile, type CollaborationModelProfile, type CollaborationModelProfiles } from "@t3tools/contracts/settings";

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

function canonicalModelSlug(provider: ServerProvider, modelSlug: string): string {
  const trimmed = modelSlug.trim();
  if (trimmed.length === 0) return trimmed;
  return (
    provider.models.find((model) => model.slug === trimmed || model.aliases?.includes(trimmed))
      ?.slug ?? trimmed
  );
}

export function evaluateProviderQuota(input: ProviderQuotaInput): ProviderQuotaEvaluation {
  const { provider, modelSlug, profileCostTier, nowMs } = input;
  const limits = provider.usageLimits;
  const slug = modelSlug === undefined ? undefined : canonicalModelSlug(provider, modelSlug);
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
  readonly participatingModelSlugs?:
    | ReadonlyMap<ProviderInstanceId, string | ReadonlyArray<string> | ReadonlySet<string>>
    | undefined;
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

function normalizeParticipatingSlugs(
  value: string | ReadonlyArray<string> | ReadonlySet<string> | undefined,
): ReadonlyArray<string> {
  if (value === undefined) return [];
  const raw = typeof value === "string" ? [value] : [...value];
  const seen = new Set<string>();
  const slugs: string[] = [];
  for (const slug of raw) {
    const trimmed = slug.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    slugs.push(trimmed);
  }
  return slugs;
}

const QUOTA_TIGHTNESS_RANK: Readonly<Record<OrchestratorMcpQuotaStatus, number>> = {
  healthy: 0,
  payg: 1,
  busy: 2,
  low: 3,
  unknown: 4,
  exhausted: 5,
};

function compareQuotaTightness(
  left: ProviderQuotaEvaluation,
  right: ProviderQuotaEvaluation,
): number {
  const statusDelta =
    QUOTA_TIGHTNESS_RANK[left.summary?.status ?? "unknown"] -
    QUOTA_TIGHTNESS_RANK[right.summary?.status ?? "unknown"];
  if (statusDelta !== 0) return statusDelta;
  const usedDelta = (left.summary?.maxUsedPercent ?? -1) - (right.summary?.maxUsedPercent ?? -1);
  if (usedDelta !== 0) return usedDelta;
  if (left.resetsAt === right.resetsAt) return 0;
  return left.resetsAt < right.resetsAt ? 1 : -1;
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
    const rawSlugs = normalizeParticipatingSlugs(
      input.participatingModelSlugs?.get(provider.instanceId),
    );
    const canonicalSlugs: string[] = [];
    const seenSlugs = new Set<string>();
    for (const rawSlug of rawSlugs) {
      const canonical = canonicalModelSlug(provider, rawSlug);
      if (canonical.length === 0 || seenSlugs.has(canonical)) continue;
      seenSlugs.add(canonical);
      canonicalSlugs.push(canonical);
    }
    let chosen: ProviderQuotaEvaluation | undefined;
    for (const modelSlug of canonicalSlugs) {
      const profile =
        input.modelProfiles === undefined
          ? undefined
          : resolveCollaborationModelProfile(input.modelProfiles, provider.instanceId, modelSlug);
      const candidate = evaluateProviderQuota({
        provider,
        modelSlug,
        ...(profile === undefined ? {} : { profileCostTier: profile.costTier }),
        nowMs: input.nowMs,
      });
      if (candidate.summary === undefined) continue;
      if (chosen === undefined || compareQuotaTightness(candidate, chosen) > 0) {
        chosen = candidate;
      }
    }
    const evaluation = chosen ?? evaluateProviderQuota({ provider, nowMs: input.nowMs });
    const summary = evaluation.summary;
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
