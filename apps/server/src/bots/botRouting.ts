import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { type ServerProvider, isProviderAvailable } from "@t3tools/contracts/server";
import { type ServerSettings, resolveCollaborationModelProfile, resolveProjectProviderInstanceEnabled } from "@t3tools/contracts/settings";
import { isBotEffortOptionKey } from "@t3tools/shared/botAvatars";
import { evaluateProviderQuota } from "@t3tools/shared/quotaSummary";
import { QUOTA_STATUS_RANK } from "../mcp/quotaRouting.ts";

export const isBotEffort = isBotEffortOptionKey;

export function selectAutoBotModel(input: {
  providers: readonly ServerProvider[];
  registered: ReadonlySet<ProviderInstanceId>;
  settings: ServerSettings;
  preferred: ModelSelection | null;
  projectId: ProjectId;
  task: string;
  nowMs: number;
}) {
  const { providers, registered, settings, preferred, projectId, task, nowMs } = input;
  const candidates = providers.flatMap((provider) => {
    if (
      !registered.has(provider.instanceId) ||
      !provider.installed ||
      !provider.enabled ||
      !isProviderAvailable(provider) ||
      provider.status === "disabled" ||
      provider.status === "error" ||
      provider.auth.status === "unauthenticated" ||
      !resolveProjectProviderInstanceEnabled(settings, projectId, provider.instanceId)
    )
      return [];
    return provider.models.flatMap((model) => {
      if (
        !model.isCustom &&
        settings.providerModelPreferences?.[provider.instanceId]?.hiddenModels.includes(model.slug)
      )
        return [];
      const profile = resolveCollaborationModelProfile(
        settings.collaboration.modelProfiles,
        provider.instanceId,
        model.slug,
      );
      if (profile?.avoidFor?.some((term) => task.toLowerCase().includes(term.toLowerCase())))
        return [];
      const quota = evaluateProviderQuota({
        provider,
        modelSlug: model.slug,
        profileCostTier: profile?.costTier,
        nowMs,
      }).summary;
      if (quota?.status === "exhausted") return [];
      const rank = QUOTA_STATUS_RANK[quota?.status ?? "unknown"];
      const cost = { low: 0, payg: 0, medium: 1, high: 2 }[profile?.costTier ?? "medium"];
      const exact = preferred?.instanceId === provider.instanceId && preferred.model === model.slug;
      const pool = exact
        ? 0
        : preferred?.model === model.slug &&
            providers.some(
              (p) => p.instanceId === preferred.instanceId && p.driver === provider.driver,
            )
          ? 1
          : 2;
      const selection: ModelSelection = exact
        ? preferred
        : pool === 1 && preferred?.options !== undefined
          ? { instanceId: provider.instanceId, model: model.slug, options: preferred.options }
          : { instanceId: provider.instanceId, model: model.slug };
      return [
        {
          selection,
          rank,
          cost,
          pool,
          used: quota?.maxUsedPercent ?? 100,
        },
      ];
    });
  });
  return candidates.sort(
    (a, b) => a.rank - b.rank || a.pool - b.pool || a.cost - b.cost || a.used - b.used,
  )[0]?.selection;
}
