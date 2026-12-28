import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import { buildTraitsTriggerDisplay } from "@t3tools/client-runtime/model-traits";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { isManagedSettingPath } from "@t3tools/contracts/managedPolicy";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { CollaborationConfirmationPolicy } from "@t3tools/contracts/providerPolicy";
import type { ServerConfig } from "@t3tools/contracts/server";
import {
  CollaborationDispatchStrategy,
  CollaborationQuotaRouting,
  type CollaborationSettings,
  type ServerSettingsPatch,
} from "@t3tools/contracts/settings";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import { T, useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { buildModelOptions, groupByProvider } from "../../lib/modelOptions";
import { resolveProviderOptionDescriptors } from "../../lib/providerOptions";
import { appAtomRegistry } from "../../state/atom-registry";
import { useEnvironmentServerConfig } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { COLLABORATION_POLICY_COPY } from "../threads/collaborationPolicyCopy";
import { ThreadSettingsPickerScreen } from "../threads/ThreadSettingsSheet";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { EnvironmentCollaborationBots } from "./CollaborationBotsSection";
import { type SettingsTarget, useSettingsEnvironmentFilter } from "./settings-environment-filter";
import { useSettingsWriter } from "./useSettingsWriter";

type ModelRole = "defaultPlanner" | "defaultWorker";
type CollaborationPatch = NonNullable<ServerSettingsPatch["collaboration"]>;

const WORKER_COUNT_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8] as const;

function isProfileOverrideKey(key: string, instanceIds: ReadonlyArray<string>): boolean {
  return instanceIds.some(
    (instanceId) => key.startsWith(`${instanceId}:`) && key.length > instanceId.length + 1,
  );
}

function useCollaborationWriter(target: SettingsTarget) {
  const { environmentId } = target;
  const serverConfig = useEnvironmentServerConfig(environmentId) ?? target.serverConfig;
  const permitted = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const writeSettings = useSettingsWriter();
  const canWrite = (field: keyof CollaborationSettings) =>
    permitted &&
    !saving &&
    !isManagedSettingPath(serverConfig.managedPolicy, `collaboration.${field}`);
  const botModeManaged = isManagedSettingPath(serverConfig.managedPolicy, "botModeEnabled");
  const botModeManagedBy = botModeManaged ? serverConfig.managedPolicy?.organization : undefined;
  const canWriteBotMode = permitted && !saving && !botModeManaged;
  const write = async (
    field: keyof CollaborationSettings,
    change: (current: CollaborationSettings) => CollaborationPatch,
  ) => {
    const config = appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId));
    if (
      savingRef.current ||
      !config ||
      !readEnvironmentScope(environmentId, AuthSettingsWriteScope) ||
      isManagedSettingPath(config.managedPolicy, `collaboration.${field}`)
    ) {
      return false;
    }
    const collaboration = change(config.settings.collaboration);
    if (Object.keys(collaboration).length === 0) return true;
    savingRef.current = true;
    setSaving(true);
    return Promise.resolve()
      .then(() =>
        writeSettings([{ environment: target }], [{ environmentId, patch: { collaboration } }]),
      )
      .finally(() => {
        savingRef.current = false;
        setSaving(false);
      });
  };
  const writeBotMode = async (enabled: boolean) => {
    const config = appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId));
    if (
      savingRef.current ||
      !config ||
      !readEnvironmentScope(environmentId, AuthSettingsWriteScope) ||
      isManagedSettingPath(config.managedPolicy, "botModeEnabled")
    ) {
      return false;
    }
    savingRef.current = true;
    setSaving(true);
    return Promise.resolve()
      .then(() =>
        writeSettings(
          [{ environment: target }],
          [{ environmentId, patch: { botModeEnabled: enabled } }],
        ),
      )
      .finally(() => {
        savingRef.current = false;
        setSaving(false);
      });
  };
  return { canWrite, canWriteBotMode, botModeManagedBy, write, writeBotMode };
}

function useDefaultModelLabel(config: ServerConfig | null, selection: ModelSelection | null) {
  const m = useMessages();
  if (!selection) return undefined;
  const provider = config?.providers.find(
    (provider) => provider.instanceId === selection.instanceId,
  );
  const model = provider?.models.find((model) => model.slug === selection.model);
  const traits = buildTraitsTriggerDisplay(
    {
      descriptors: resolveProviderOptionDescriptors({
        capabilities: model?.capabilities,
        selections: selection.options,
      }),
      primarySelectDescriptorId: null,
      ultrathinkPromptControlled: false,
      modelSelection: selection,
    },
    m,
  ).label;
  return [model?.name ?? selection.model, traits].filter(Boolean).join(" · ");
}

function EnvironmentCollaborationSettings({ target }: { readonly target: SettingsTarget }) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const config = useEnvironmentServerConfig(target.environmentId);
  const botConfig = config;
  const supportsBotMode =
    (botConfig?.environment.capabilities.botMode ??
      target.serverConfig.environment.capabilities.botMode) === true;
  const botModeEnabled =
    botConfig?.settings.botModeEnabled ?? target.serverConfig.settings.botModeEnabled;
  const { canWrite, canWriteBotMode, botModeManagedBy, write, writeBotMode } =
    useCollaborationWriter(target);
  const {
    defaultPlanner,
    defaultWorker,
    confirmationPolicy,
    dispatchStrategy,
    quotaRouting,
    maxConcurrentWorkers,
    modelProfiles,
  } = target.serverConfig.settings.collaboration;
  const plannerLabel = useDefaultModelLabel(config, defaultPlanner);
  const workerLabel = useDefaultModelLabel(config, defaultWorker?.modelSelection ?? null);
  const isolationLabels = { shared: gt`Shared`, worktree: gt`Worktree` };
  const dispatchStrategyLabels = {
    auto: gt`Adaptive by task (Recommended)`,
    "prefer-default": gt`Prefer default worker`,
  };
  const quotaRoutingLabels = {
    balanced: gt`Auto-balance same-model accounts`,
    off: gt`Off`,
  };
  const tierLabels = {
    frontier: gt`Frontier`,
    balanced: gt`Balanced`,
    fast: gt`Fast`,
  } as const;
  const costTierLabels = {
    high: gt`High`,
    medium: gt`Medium`,
    low: gt`Low`,
    payg: gt`Pay as you go`,
  } as const;
  const instanceIds = (config?.providers ?? []).map((provider) => String(provider.instanceId));
  const profileEntries = Object.entries(modelProfiles);
  const openModel = (role: ModelRole) =>
    navigation.navigate("SettingsCollaborationModel", {
      environmentId: target.environmentId,
      role,
    });

  return (
    <View className="gap-5">
      <Text accessibilityRole="header" className="px-2 font-t3-medium text-foreground">
        {target.label}
      </Text>
      {supportsBotMode ? (
        <SettingsSection
          footer={gt`Create AI teammates with their own role, model, avatar, and long-term memory. Bots can keep personal memory and shared project memory across threads.`}
        >
          <SettingsSwitchRow
            icon="person.2"
            label={gt`Bot mode`}
            {...(botModeManagedBy
              ? {
                  subtitle: gt`Managed by ${{ organization: botModeManagedBy }}.`,
                }
              : {})}
            value={botModeEnabled === true}
            disabled={!canWriteBotMode}
            onValueChange={(value) => void writeBotMode(value)}
          />
        </SettingsSection>
      ) : null}
      <SettingsSection footer={gt`New collaborative threads start with this coordinator model.`}>
        <SettingsRow
          icon="doc.text"
          label={gt`Default planner model`}
          value={plannerLabel ?? gt`Use current model`}
          valuePosition="below"
          disabled={!canWrite("defaultPlanner")}
          onPress={() => openModel("defaultPlanner")}
        />
        {defaultPlanner ? (
          <ListActionRow
            label={gt`Use current model`}
            disabled={!canWrite("defaultPlanner")}
            onPress={() => void write("defaultPlanner", () => ({ defaultPlanner: null }))}
          />
        ) : null}
      </SettingsSection>
      <SettingsSection
        footer={
          dispatchStrategy === "auto"
            ? gt`Fallback worker model and workspace when not explicitly specified or when auto-selection does not pick another model.`
            : gt`Delegated implementation tasks use this model and workspace by default.`
        }
      >
        <SettingsRow
          icon="hammer"
          label={gt`Default worker model`}
          value={workerLabel ?? gt`Choose model`}
          valuePosition="below"
          disabled={!canWrite("defaultWorker")}
          onPress={() => openModel("defaultWorker")}
        />
        {defaultWorker ? (
          <ListActionRow
            label={gt`Clear worker`}
            disabled={!canWrite("defaultWorker")}
            onPress={() => void write("defaultWorker", () => ({ defaultWorker: null }))}
          />
        ) : null}
      </SettingsSection>
      {defaultWorker ? (
        <SettingsSection title={gt`Default worker isolation`}>
          {(["shared", "worktree"] as const).map((isolation, index) => (
            <ListChoiceRow
              key={isolation}
              label={isolationLabels[isolation]}
              selected={defaultWorker.isolation === isolation}
              separated={index > 0}
              disabled={!canWrite("defaultWorker")}
              onPress={() =>
                void write("defaultWorker", (current) =>
                  current.defaultWorker && current.defaultWorker.isolation !== isolation
                    ? { defaultWorker: { ...current.defaultWorker, isolation } }
                    : {},
                )
              }
            />
          ))}
        </SettingsSection>
      ) : null}
      <SettingsSection title={gt`Default confirmation policy`}>
        {CollaborationConfirmationPolicy.literals.map((policy, index) => (
          <ListChoiceRow
            key={policy}
            label={m(COLLABORATION_POLICY_COPY[policy].label)}
            description={m(COLLABORATION_POLICY_COPY[policy].description)}
            selected={confirmationPolicy === policy}
            separated={index > 0}
            disabled={!canWrite("confirmationPolicy")}
            onPress={() =>
              void write("confirmationPolicy", (current) =>
                current.confirmationPolicy === policy ? {} : { confirmationPolicy: policy },
              )
            }
          />
        ))}
      </SettingsSection>
      <SettingsSection
        title={gt`Dispatch strategy`}
        footer={gt`Controls whether the coordinator picks worker models and effort by task fit or defaults to the configured worker.`}
      >
        {CollaborationDispatchStrategy.literals.map((strategy, index) => (
          <ListChoiceRow
            key={strategy}
            label={dispatchStrategyLabels[strategy]}
            selected={dispatchStrategy === strategy}
            separated={index > 0}
            disabled={!canWrite("dispatchStrategy")}
            onPress={() =>
              void write("dispatchStrategy", (current) =>
                current.dispatchStrategy === strategy ? {} : { dispatchStrategy: strategy },
              )
            }
          />
        ))}
      </SettingsSection>
      <SettingsSection
        title={gt`Quota routing`}
        footer={gt`Balances delegated tasks across multiple accounts for the same model based on remaining quota.`}
      >
        {CollaborationQuotaRouting.literals.map((routing, index) => (
          <ListChoiceRow
            key={routing}
            label={quotaRoutingLabels[routing]}
            selected={quotaRouting === routing}
            separated={index > 0}
            disabled={!canWrite("quotaRouting")}
            onPress={() =>
              void write("quotaRouting", (current) =>
                current.quotaRouting === routing ? {} : { quotaRouting: routing },
              )
            }
          />
        ))}
      </SettingsSection>
      <SettingsSection
        title={gt`Max concurrent workers`}
        footer={gt`Soft cap on how many delegated workers the coordinator runs in parallel.`}
      >
        <View className="flex-row flex-wrap gap-2 bg-grouped-card px-4 py-3">
          {WORKER_COUNT_OPTIONS.map((count) => (
            <Chip
              key={count}
              label={String(count)}
              selected={maxConcurrentWorkers === count}
              disabled={!canWrite("maxConcurrentWorkers")}
              accessibilityLabel={gt`Max concurrent workers: ${{ count }}`}
              onPress={() =>
                void write("maxConcurrentWorkers", (current) =>
                  current.maxConcurrentWorkers === count ? {} : { maxConcurrentWorkers: count },
                )
              }
            />
          ))}
        </View>
      </SettingsSection>
      <SettingsSection
        title={gt`Model capability profiles`}
        footer={gt`Hints smart dispatch uses when choosing workers. Run /sync-model-profiles in chat to refresh profiles from the last 90 days of local runs.`}
      >
        {profileEntries.length === 0 ? (
          <View className="bg-grouped-card px-4 py-3">
            <Text textRole="footnote" className="text-foreground-muted">
              <T>No model profiles configured yet.</T>
            </Text>
          </View>
        ) : (
          profileEntries.map(([key, profile], index) => {
            const override = isProfileOverrideKey(key, instanceIds);
            return (
              <View
                key={key}
                className={
                  index > 0
                    ? "gap-2 border-t border-border-subtle bg-grouped-card px-4 py-3"
                    : "gap-2 bg-grouped-card px-4 py-3"
                }
              >
                <View className="flex-row items-start justify-between gap-3">
                  <View className="min-w-0 flex-1 gap-1">
                    <Text textRole="body" className="font-t3-medium text-foreground">
                      {key}
                    </Text>
                    <View className="flex-row flex-wrap items-center gap-1.5">
                      <View className="rounded-2xl bg-subtle px-2.5 py-0.5">
                        <Text textRole="caption" className="text-foreground-muted">
                          {override ? gt`Instance override` : gt`Shared model`}
                        </Text>
                      </View>
                      <Text textRole="footnote" className="text-foreground-muted">
                        {tierLabels[profile.tier]} · {costTierLabels[profile.costTier]}
                      </Text>
                    </View>
                  </View>
                  <Button
                    size="compact"
                    tone="text"
                    label={gt`Reset`}
                    accessibilityLabel={gt`Reset model profile for ${{ model: key }}`}
                    disabled={!canWrite("modelProfiles")}
                    onPress={() =>
                      void write("modelProfiles", (current) =>
                        Object.hasOwn(current.modelProfiles, key)
                          ? { modelProfiles: { [key]: null } }
                          : {},
                      )
                    }
                  />
                </View>
                {profile.avoidFor !== undefined && profile.avoidFor.length > 0 ? (
                  <View className="flex-row flex-wrap items-center gap-1.5">
                    <Text textRole="footnote" className="text-foreground-muted">
                      {gt`Avoid for`}
                    </Text>
                    {profile.avoidFor.map((tag) => (
                      <View key={tag} className="rounded-2xl bg-subtle px-2.5 py-0.5">
                        <Text textRole="caption" className="text-foreground-muted">
                          {tag}
                        </Text>
                      </View>
                    ))}
                  </View>
                ) : null}
                {profile.note ? (
                  <Text textRole="footnote" className="text-foreground-muted">
                    {profile.note}
                  </Text>
                ) : null}
              </View>
            );
          })
        )}
      </SettingsSection>
      {supportsBotMode && botModeEnabled === true ? (
        <EnvironmentCollaborationBots target={target} config={botConfig} />
      ) : null}
    </View>
  );
}

type SettingsCollaborationParams = { readonly environmentId?: EnvironmentId } | undefined;

export function SettingsCollaborationRouteScreen({
  route,
}: StaticScreenProps<SettingsCollaborationParams>) {
  const gt = useGT();
  const menu = useSettingsEnvironmentMenu();
  const { availableTargets, selectedTargets, selectEnvironment } = useSettingsEnvironmentFilter();
  const routeEnvironmentId = route.params?.environmentId;
  const appliedEnvironmentRef = useRef<EnvironmentId | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- initializes the settings scope to the Bot environment that opened Collaboration
  useEffect(() => {
    if (
      routeEnvironmentId === undefined ||
      appliedEnvironmentRef.current === routeEnvironmentId ||
      !availableTargets.some((target) => target.environmentId === routeEnvironmentId)
    ) {
      return;
    }
    appliedEnvironmentRef.current = routeEnvironmentId;
    selectEnvironment(routeEnvironmentId);
  }, [availableTargets, routeEnvironmentId, selectEnvironment]);
  return (
    <SettingsScreen title={gt`Collaboration`} menus={[menu]}>
      <ScreenScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-8 px-5 py-4"
      >
        {selectedTargets.length > 0 ? (
          selectedTargets.map((target) => (
            <EnvironmentCollaborationSettings key={target.environmentId} target={target} />
          ))
        ) : (
          <Text className="text-foreground-muted">
            <T>Connect to an environment to configure collaboration.</T>
          </Text>
        )}
      </ScreenScrollView>
    </SettingsScreen>
  );
}

export function SettingsCollaborationModelRouteScreen({
  route,
}: StaticScreenProps<{ readonly environmentId: EnvironmentId; readonly role: ModelRole }>) {
  const gt = useGT();
  const { availableTargets } = useSettingsEnvironmentFilter();
  const { environmentId, role } = route.params;
  const target = availableTargets.find((target) => target.environmentId === environmentId);
  const permitted = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const title = role === "defaultPlanner" ? gt`Default planner model` : gt`Default worker model`;
  if (
    !target ||
    !permitted ||
    isManagedSettingPath(target.serverConfig.managedPolicy, `collaboration.${role}`)
  ) {
    return (
      <SettingsScreen title={title}>
        <Text className="p-5 text-foreground-muted">
          <T>This setting is unavailable.</T>
        </Text>
      </SettingsScreen>
    );
  }
  return <CollaborationModelPicker target={target} role={role} title={title} />;
}

function collaborationModel(settings: CollaborationSettings, role: ModelRole) {
  return role === "defaultPlanner"
    ? settings.defaultPlanner
    : (settings.defaultWorker?.modelSelection ?? null);
}

function CollaborationModelPicker(props: {
  readonly target: SettingsTarget;
  readonly role: ModelRole;
  readonly title: string;
}) {
  const navigation = useNavigation();
  const { target, role } = props;
  const { write } = useCollaborationWriter(target);
  const config = useEnvironmentServerConfig(target.environmentId);
  const initial = collaborationModel(target.serverConfig.settings.collaboration, role);
  const [edited, setEdited] = useState<ModelSelection | null>(null);
  const selection = edited ?? initial;
  const editedRef = useRef<ModelSelection | null>(null);
  const select = (model: ModelSelection) => {
    editedRef.current = model;
    setEdited(model);
  };
  const models = buildModelOptions(config, selection, undefined, null);
  const current = models.find(
    (model) =>
      model.selection.instanceId === selection?.instanceId &&
      model.selection.model === selection.model,
  );
  const save = async () => {
    const next = editedRef.current;
    if (next === null) {
      navigation.goBack();
      return;
    }
    const saved = await write(role, (current) => {
      const savedModel = collaborationModel(current, role);
      if (savedModel && modelSelectionsEqual(savedModel, next)) return {};
      return role === "defaultPlanner"
        ? { defaultPlanner: next }
        : {
            defaultWorker: {
              modelSelection: next,
              isolation: current.defaultWorker?.isolation ?? "shared",
            },
          };
    });
    if (saved && navigation.isFocused()) navigation.goBack();
  };
  return (
    <ThreadSettingsPickerScreen
      environmentId={target.environmentId}
      projectId={null}
      cwd={null}
      providerGroups={groupByProvider(models)}
      selectedModel={selection}
      optionDescriptors={resolveProviderOptionDescriptors({
        capabilities: current?.capabilities,
        selections: selection?.options,
      })}
      onSelectModel={(option) => select(option.selection)}
      onUpdateOptionSelections={(options) => {
        if (selection) select({ ...selection, options });
      }}
      title={props.title}
      onClose={() => navigation.goBack()}
      onDone={() => void save()}
    />
  );
}
