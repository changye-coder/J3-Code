import type { OrchestratorMcpDelegateTaskInput, OrchestratorMcpQuotaStatus } from "@t3tools/contracts/orchestratorMcp";
import { type ServerProvider, isProviderAvailable } from "@t3tools/contracts/server";
import { type CollaborationModelProfiles, type CollaborationQuotaRouting, resolveCollaborationModelProfile } from "@t3tools/contracts/settings";
import {
  evaluateProviderQuota,
  modelQuotaOverride,
  summarizeProviderQuota,
} from "@t3tools/shared/quotaSummary";

export { modelQuotaOverride, summarizeProviderQuota };

export const QUOTA_STATUS_RANK: Readonly<Record<OrchestratorMcpQuotaStatus, number>> = {
  healthy: 0,
  payg: 1,
  busy: 2,
  low: 3,
  unknown: 4,
  exhausted: 5,
};

type RoutingQuota = ReturnType<typeof evaluateProviderQuota>;

function compareQuota(left: RoutingQuota, right: RoutingQuota) {
  return (
    QUOTA_STATUS_RANK[left.summary?.status ?? "unknown"] -
      QUOTA_STATUS_RANK[right.summary?.status ?? "unknown"] ||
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
    evaluateProviderQuota({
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
