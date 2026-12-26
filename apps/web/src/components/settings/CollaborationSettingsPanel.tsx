import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import { CollaborationConfirmationPolicy } from "@t3tools/contracts/providerPolicy";
import {
  CollaborationDispatchStrategy,
  CollaborationQuotaRouting,
} from "@t3tools/contracts/settings";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type ManagedPolicySummary } from "@t3tools/contracts/managedPolicy";
import { type ModelSelection } from "@t3tools/contracts/modelSelection";
import { createModelSelection, pickModelSelection } from "@t3tools/shared/model";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { getAppModelOptionsForInstance } from "../../modelSelection";
import {
  applyProviderInstanceSettings,
  deriveProviderInstanceEntries,
  NO_PROVIDER_MODEL_SELECTION,
} from "../../providerInstances";
import { useEnvironmentProviders } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { COLLABORATION_POLICY_COPY } from "../collaborationPolicyCopy";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { TraitsPicker } from "../chat/TraitsPicker";
import { Button } from "../ui/button";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { CollaborationBotsSection } from "./CollaborationBotsSection";
import { CollaborationModelProfilesSection } from "./CollaborationModelProfilesSection";
import { useSettingsScope } from "./SettingsScopeContext";
import {
  SETTINGS_PICKER_TRIGGER_CLASSNAME,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
  useSettingsSearchTargetId,
} from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const WORKER_COUNT_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8] as const;
const ADVANCED_COLLABORATION_SETTING_IDS = new Set([
  "collaboration-dispatch-strategy",
  "collaboration-quota-routing",
  "collaboration-max-concurrent-workers",
]);

export function CollaborationSettingsPanel() {
  const { environment } = useSettingsScope();
  return (
    <SettingsPageContainer>
      {environment?.serverConfig ? (
        <CollaborationSettings
          environmentId={environment.environmentId}
          managedPolicy={environment.serverConfig.managedPolicy}
          supportsBotMode={environment.serverConfig.environment?.capabilities?.botMode === true}
        />
      ) : (
        <p className="text-sm text-muted-foreground">
          <T>Connect to an environment to configure collaboration.</T>
        </p>
      )}
    </SettingsPageContainer>
  );
}

function CollaborationSettings({
  environmentId,
  managedPolicy,
  supportsBotMode,
}: {
  readonly environmentId: EnvironmentId;
  readonly managedPolicy?: ManagedPolicySummary | undefined;
  readonly supportsBotMode: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const setting = useSearchableSetting();
  const searchTargetId = useSettingsSearchTargetId();
  const settings = useEnvironmentSettings(environmentId);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const providers = useEnvironmentProviders().get(environmentId);
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const [advancedOpen, setAdvancedOpen] = useState(
    () => searchTargetId !== null && ADVANCED_COLLABORATION_SETTING_IDS.has(searchTargetId),
  );
  const [seenSearchTargetId, setSeenSearchTargetId] = useState<string | null>(searchTargetId);
  if (seenSearchTargetId !== searchTargetId) {
    setSeenSearchTargetId(searchTargetId);
    if (
      searchTargetId !== null &&
      ADVANCED_COLLABORATION_SETTING_IDS.has(searchTargetId) &&
      !advancedOpen
    ) {
      setAdvancedOpen(true);
    }
  }
  const entries = applyProviderInstanceSettings(
    deriveProviderInstanceEntries(providers ?? []),
    settings,
    null,
  );
  const {
    defaultPlanner,
    defaultWorker,
    confirmationPolicy,
    dispatchStrategy,
    quotaRouting,
    maxConcurrentWorkers,
    modelProfiles,
    bots,
  } = settings.collaboration;
  const isolationLabels = { shared: gt`Shared`, worktree: gt`Worktree` };
  const dispatchStrategyLabels = {
    auto: gt`Adaptive by task (Recommended)`,
    "prefer-default": gt`Prefer default worker`,
  };
  const quotaRoutingLabels = {
    balanced: gt`Auto-balance same-model accounts`,
    off: gt`Off`,
  };
  const { description } = COLLABORATION_POLICY_COPY[confirmationPolicy];
  const renderModelPicker = (
    selection: ModelSelection | null,
    label: string,
    placeholder: string,
    onChange: (selection: ModelSelection) => void,
  ) => {
    const entry = entries.find((candidate) => candidate.instanceId === selection?.instanceId);
    const target = selection ?? NO_PROVIDER_MODEL_SELECTION;
    const options = new Map(
      entries.map((candidate) => [
        candidate.instanceId,
        getAppModelOptionsForInstance(
          settings,
          candidate,
          candidate.instanceId === target.instanceId ? target.model : null,
        ),
      ]),
    );
    return (
      <>
        <ProviderModelPicker
          environmentId={environmentId}
          activeInstanceId={target.instanceId}
          model={target.model}
          lockedProvider={null}
          instanceEntries={entries}
          modelOptionsByInstance={options}
          triggerAriaLabel={label}
          {...(selection ? {} : { triggerLabel: placeholder })}
          disabled={!canWrite}
          triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
          onInstanceModelChange={(instanceId, model) =>
            onChange(pickModelSelection(target, instanceId, model))
          }
        />
        {selection && entry ? (
          <TraitsPicker
            provider={entry.driverKind}
            instanceId={entry.instanceId}
            models={entry.models}
            model={selection.model}
            modelOptions={selection.options}
            allowPromptInjectedEffort={false}
            disabled={!canWrite}
            triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
            onModelOptionsChange={(options) =>
              onChange(createModelSelection(selection.instanceId, selection.model, options))
            }
          />
        ) : null}
      </>
    );
  };

  return (
    <>
      <SettingsSection title={gt`Collaboration`}>
        {supportsBotMode ? (
          <SettingsRow
            id="collaboration-bot-mode"
            title={gt`Bot mode`}
            serverScoped
            managedPaths={["botModeEnabled"]}
            description={gt`Create AI teammates with their own role, model, avatar, and long-term memory. Bots can keep personal memory and shared project memory across threads.`}
            control={
              <Switch
                checked={settings.botModeEnabled === true}
                disabled={!canWrite}
                aria-label={gt`Bot mode`}
                onCheckedChange={(checked) => updateSettings({ botModeEnabled: Boolean(checked) })}
              />
            }
          />
        ) : null}
        <SettingsRow
          {...setting("collaboration-default-planner")}
          serverScoped
          managedPaths={["collaboration.defaultPlanner"]}
          description={<T>New collaborative threads start with this coordinator model.</T>}
          control={
            <div className="flex flex-wrap items-center justify-end gap-1.5">
              {renderModelPicker(
                defaultPlanner,
                gt`Default planner model`,
                gt`Use current model`,
                (selection) => updateSettings({ collaboration: { defaultPlanner: selection } }),
              )}
              {defaultPlanner ? (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={!canWrite}
                  onClick={() => updateSettings({ collaboration: { defaultPlanner: null } })}
                >
                  <T>Use current model</T>
                </Button>
              ) : null}
            </div>
          }
        />
        <SettingsRow
          {...setting("collaboration-default-worker")}
          serverScoped
          managedPaths={["collaboration.defaultWorker"]}
          description={
            dispatchStrategy === "auto" ? (
              <T>
                Fallback worker model and workspace when not explicitly specified or when
                auto-selection does not pick another model.
              </T>
            ) : (
              <T>Delegated implementation tasks use this model and workspace by default.</T>
            )
          }
          control={
            <div className="flex flex-wrap items-center justify-end gap-1.5">
              {renderModelPicker(
                defaultWorker?.modelSelection ?? null,
                gt`Default worker model`,
                gt`Choose model`,
                (selection) =>
                  updateSettings({
                    collaboration: {
                      defaultWorker: {
                        modelSelection: selection,
                        isolation: defaultWorker?.isolation ?? "shared",
                      },
                    },
                  }),
              )}
              {defaultWorker ? (
                <>
                  <Select
                    value={defaultWorker.isolation}
                    disabled={!canWrite}
                    onValueChange={(isolation) => {
                      if (isolation !== null) {
                        updateSettings({
                          collaboration: { defaultWorker: { ...defaultWorker, isolation } },
                        });
                      }
                    }}
                  >
                    <SelectTrigger size="sm" aria-label={gt`Default worker isolation`}>
                      <SelectValue>{isolationLabels[defaultWorker.isolation]}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup align="end" alignItemWithTrigger={false}>
                      <SelectItem value="shared">{isolationLabels.shared}</SelectItem>
                      <SelectItem value="worktree">{isolationLabels.worktree}</SelectItem>
                    </SelectPopup>
                  </Select>
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={!canWrite}
                    onClick={() => updateSettings({ collaboration: { defaultWorker: null } })}
                  >
                    <T>Clear worker</T>
                  </Button>
                </>
              ) : null}
            </div>
          }
        />
        <SettingsRow
          {...setting("collaboration-confirmation-policy")}
          serverScoped
          managedPaths={["collaboration.confirmationPolicy"]}
          description={m(description)}
          control={
            <Select
              value={confirmationPolicy}
              disabled={!canWrite}
              onValueChange={(policy) => {
                if (policy !== null)
                  updateSettings({ collaboration: { confirmationPolicy: policy } });
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`Default confirmation policy`}>
                <SelectValue>{m(COLLABORATION_POLICY_COPY[confirmationPolicy].label)}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {CollaborationConfirmationPolicy.literals.map((policy) => (
                  <SelectItem key={policy} value={policy}>
                    {m(COLLABORATION_POLICY_COPY[policy].label)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />
        <div className="px-3 py-1.5">
          <CollapsibleSectionHeader
            expanded={advancedOpen}
            onClick={() => setAdvancedOpen((open) => !open)}
          >
            <T>Advanced</T>
          </CollapsibleSectionHeader>
        </div>
        {advancedOpen ? (
          <>
            <SettingsRow
              {...setting("collaboration-dispatch-strategy")}
              serverScoped
              managedPaths={["collaboration.dispatchStrategy"]}
              description={
                <T>
                  Controls whether the coordinator picks worker models and effort by task fit or
                  defaults to the configured worker.
                </T>
              }
              control={
                <Select
                  value={dispatchStrategy}
                  disabled={!canWrite}
                  onValueChange={(strategy) => {
                    if (strategy !== null)
                      updateSettings({ collaboration: { dispatchStrategy: strategy } });
                  }}
                >
                  <SelectTrigger size="sm" aria-label={gt`Dispatch strategy`}>
                    <SelectValue>{dispatchStrategyLabels[dispatchStrategy]}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="end" alignItemWithTrigger={false}>
                    {CollaborationDispatchStrategy.literals.map((strategy) => (
                      <SelectItem key={strategy} value={strategy}>
                        {dispatchStrategyLabels[strategy]}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              }
            />
            <SettingsRow
              {...setting("collaboration-quota-routing")}
              serverScoped
              managedPaths={["collaboration.quotaRouting"]}
              description={
                <T>
                  Balances delegated tasks across multiple accounts for the same model based on
                  remaining quota.
                </T>
              }
              control={
                <Select
                  value={quotaRouting}
                  disabled={!canWrite}
                  onValueChange={(routing) => {
                    if (routing !== null)
                      updateSettings({ collaboration: { quotaRouting: routing } });
                  }}
                >
                  <SelectTrigger size="sm" aria-label={gt`Quota routing`}>
                    <SelectValue>{quotaRoutingLabels[quotaRouting]}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="end" alignItemWithTrigger={false}>
                    {CollaborationQuotaRouting.literals.map((routing) => (
                      <SelectItem key={routing} value={routing}>
                        {quotaRoutingLabels[routing]}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              }
            />
            <SettingsRow
              {...setting("collaboration-max-concurrent-workers")}
              serverScoped
              managedPaths={["collaboration.maxConcurrentWorkers"]}
              description={
                <T>Soft cap on how many delegated workers the coordinator runs in parallel.</T>
              }
              control={
                <Select
                  value={String(maxConcurrentWorkers)}
                  disabled={!canWrite}
                  onValueChange={(value) => {
                    if (value !== null) {
                      updateSettings({
                        collaboration: { maxConcurrentWorkers: Number(value) },
                      });
                    }
                  }}
                >
                  <SelectTrigger size="sm" aria-label={gt`Max concurrent workers`}>
                    <SelectValue>{String(maxConcurrentWorkers)}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="end" alignItemWithTrigger={false}>
                    {WORKER_COUNT_OPTIONS.map((count) => (
                      <SelectItem key={count} value={String(count)}>
                        {String(count)}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              }
            />
          </>
        ) : null}
      </SettingsSection>
      <CollaborationModelProfilesSection
        environmentId={environmentId}
        profiles={modelProfiles}
        entries={entries}
        canWrite={canWrite}
        managedPolicy={managedPolicy}
      />
      {supportsBotMode && settings.botModeEnabled === true ? (
        <CollaborationBotsSection
          environmentId={environmentId}
          bots={bots}
          botChatAvatarSize={settings.collaboration.botChatAvatarSize}
          entries={entries}
          canWrite={canWrite}
          managedPolicy={managedPolicy}
        />
      ) : null}
    </>
  );
}
