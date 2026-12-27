import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { BOT_MEMORY_MAX_CHARS, BOT_PROJECT_MEMORY_MAX_CHARS, BOT_SOUL_MAX_CHARS, isValidBotBadgeText, MAX_COLLABORATION_BOTS, type BotAvatarConfig, type BotChatAvatarSize, type BotId, type BotMemoryMode, type BotModelBinding, type BotRoleKind, type CollaborationBotProfile } from "@t3tools/contracts/bot";
import { isManagedSettingPath } from "@t3tools/contracts/managedPolicy";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ServerConfig } from "@t3tools/contracts/server";
import { resolveBotAutoBadges } from "@t3tools/shared/botAvatars";
import { T, useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { View } from "react-native";

import { BotAvatar, botAvatarPixelSizeForChat } from "../../components/BotAvatar";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import * as Dialog from "../../components/ui/Dialog";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { buildModelOptions } from "../../lib/modelOptions";
import { appAtomRegistry } from "../../state/atom-registry";
import { botMemoryEnvironment } from "../../state/botMemory";
import { useProjects } from "../../state/entities";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "./components/SettingsSection";
import { type SettingsTarget } from "./settings-environment-filter";
import { useSettingsWriter } from "./useSettingsWriter";

const ROLE_KIND_OPTIONS = ["lead", "worker", "both"] as const;
const MEMORY_MODE_OPTIONS = ["persistent", "ephemeral"] as const;
const CHAT_AVATAR_SIZE_OPTIONS = ["sm", "md", "lg", "xl"] as const;
const CLAUDE_PRESET_AVATAR: BotAvatarConfig = { mode: "preset", presetId: "claude" };

function roleKindLabel(roleKind: BotRoleKind, gt: ReturnType<typeof useGT>): string {
  return roleKind === "lead" ? gt`Lead` : roleKind === "worker" ? gt`Worker` : gt`Lead or worker`;
}

function memoryModeLabel(mode: BotMemoryMode, gt: ReturnType<typeof useGT>): string {
  return mode === "persistent" ? gt`Persistent` : gt`Ephemeral`;
}

function projectTitle(project: { readonly title: string; readonly workspaceRoot: string }): string {
  return project.title.trim() || project.workspaceRoot;
}

type BotsPatch = Readonly<Record<string, CollaborationBotProfile | null>>;

function useBotSettingsWriter(target: SettingsTarget, config: ServerConfig | null) {
  const environmentId = target.environmentId;
  const permitted = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const writeSettings = useSettingsWriter();
  const managed = isManagedSettingPath(config?.managedPolicy, "collaboration.bots");
  const chatAvatarSizeManaged = isManagedSettingPath(
    config?.managedPolicy,
    "collaboration.botChatAvatarSize",
  );
  const canWriteBot = (botId: BotId) =>
    permitted &&
    !managed &&
    !isManagedSettingPath(config?.managedPolicy, `collaboration.bots.${botId}`);
  const writeBots = async (patch: BotsPatch) => {
    const currentConfig = appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId));
    if (
      !readEnvironmentScope(environmentId, AuthSettingsWriteScope) ||
      isManagedSettingPath(currentConfig?.managedPolicy, "collaboration.bots")
    ) {
      return false;
    }
    return writeSettings(
      [{ environment: target }],
      [{ environmentId, patch: { collaboration: { bots: patch } } }],
    );
  };
  const writeChatAvatarSize = async (size: BotChatAvatarSize) => {
    const currentConfig = appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId));
    if (
      !readEnvironmentScope(environmentId, AuthSettingsWriteScope) ||
      isManagedSettingPath(currentConfig?.managedPolicy, "collaboration.botChatAvatarSize")
    ) {
      return false;
    }
    return writeSettings(
      [{ environment: target }],
      [{ environmentId, patch: { collaboration: { botChatAvatarSize: size } } }],
    );
  };
  return {
    canWrite: permitted && !managed,
    canWriteBot,
    canWriteChatAvatarSize: permitted && !chatAvatarSizeManaged,
    writeBots,
    writeChatAvatarSize,
  };
}

function BotListRow(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: CollaborationBotProfile;
  readonly badgeText: string | null;
  readonly modelLabel: string | undefined;
  readonly provider: Parameters<typeof BotAvatar>[0]["provider"];
  readonly driver: string | null;
  readonly canWrite: boolean;
  readonly onToggleFavorite: () => void;
  readonly onToggleEnabled: () => void;
  readonly onEdit: () => void;
}) {
  const gt = useGT();
  const { bot } = props;
  const roleKindText = roleKindLabel(bot.roleKind, gt);
  const modelLabel =
    bot.modelBinding === "fixed"
      ? (props.modelLabel ?? bot.modelSelection?.model ?? gt`Fixed model`)
      : gt`Auto dispatch`;
  return (
    <View className="gap-2 bg-grouped-card px-4 py-3">
      <View className="flex-row items-center gap-3">
        <BotAvatar
          environmentId={props.environmentId}
          avatar={bot.avatar}
          badgeText={props.badgeText}
          model={bot.modelSelection?.model}
          driver={props.driver}
          provider={props.provider}
          size={30}
        />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text textRole="body" className="font-t3-medium text-foreground" numberOfLines={1}>
            {bot.name}
          </Text>
          <Text textRole="footnote" className="text-foreground-muted" numberOfLines={1}>
            {bot.role} · {roleKindText}
          </Text>
          <Text textRole="footnote" className="text-foreground-muted" numberOfLines={1}>
            {modelLabel} ·{" "}
            {bot.memoryMode === "persistent" ? <T>Persistent memory</T> : <T>Ephemeral memory</T>}
          </Text>
        </View>
        <View className="flex-row items-center gap-1">
          <Button
            size="compact"
            tone="text"
            icon={bot.favorited ? "star.fill" : "star"}
            label={bot.favorited ? gt`Unfavorite` : gt`Favorite`}
            accessibilityLabel={
              bot.favorited
                ? gt`Unfavorite ${{ name: bot.name }}`
                : gt`Favorite ${{ name: bot.name }}`
            }
            disabled={!props.canWrite}
            onPress={props.onToggleFavorite}
          />
          <ThemedSwitch
            accessibilityLabel={gt`Enable ${{ name: bot.name }}`}
            disabled={!props.canWrite}
            value={bot.enabled}
            onValueChange={props.onToggleEnabled}
          />
        </View>
      </View>
      <View className="flex-row items-center justify-between gap-2">
        <View className="min-w-0 flex-1 flex-row flex-wrap gap-1.5">
          {!bot.enabled ? (
            <View className="rounded-2xl bg-subtle px-2.5 py-0.5">
              <Text textRole="caption" className="text-foreground-muted">
                <T>Disabled</T>
              </Text>
            </View>
          ) : null}
          {bot.favorited ? (
            <View className="rounded-2xl bg-subtle px-2.5 py-0.5">
              <Text textRole="caption" className="text-foreground-muted">
                <T>Favorite</T>
              </Text>
            </View>
          ) : null}
        </View>
        <Button
          size="compact"
          tone="text"
          label={gt`Edit`}
          accessibilityLabel={gt`Edit ${{ name: bot.name }}`}
          disabled={!props.canWrite}
          onPress={props.onEdit}
        />
      </View>
    </View>
  );
}

function ProjectSharedMemoryEditor(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly canWrite: boolean;
}) {
  const gt = useGT();
  const getProjectMemory = useAtomCommand(botMemoryEnvironment.getProjectMemory, {
    reportFailure: false,
  });
  const updateProjectMemory = useAtomCommand(botMemoryEnvironment.updateProjectMemory, {
    reportFailure: false,
  });
  const [content, setContent] = useState("");
  const [loadState, setLoadState] = useState<"loading" | "loaded" | "error">("loading");
  const [saving, setSaving] = useState(false);
  const requestSeq = useRef(0);
  const loadMemory = useEffectEvent(() =>
    getProjectMemory({
      environmentId: props.environmentId,
      input: { projectId: props.projectId },
    }),
  );

  // Keyed by (environmentId, projectId): a project switch remounts with loading state and stale
  // responses are ignored by the request token.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads project shared memory from the environment
  useEffect(() => {
    const requestId = requestSeq.current + 1;
    requestSeq.current = requestId;
    void loadMemory().then((result) => {
      if (requestSeq.current !== requestId) return;
      if (result._tag === "Success") {
        setContent(result.value.content);
        setLoadState("loaded");
      } else {
        setContent("");
        setLoadState("error");
      }
    });
    return () => {
      requestSeq.current += 1;
    };
  }, []);

  const loaded = loadState === "loaded";
  const save = async (nextContent: string) => {
    if (!props.canWrite || !loaded || saving) return;
    const requestId = requestSeq.current;
    setSaving(true);
    const result = await updateProjectMemory({
      environmentId: props.environmentId,
      input: { projectId: props.projectId, content: nextContent, mode: "replace" },
    });
    if (requestSeq.current !== requestId) return;
    setSaving(false);
    if (result._tag === "Success") {
      setContent(result.value.content);
      setLoadState("loaded");
      return;
    }
    Dialog.alert(gt`Could not save project shared memory`, gt`Try again after reconnecting.`);
  };

  if (loadState === "loading") {
    return (
      <View className="bg-grouped-card px-4 py-3">
        <Text textRole="footnote" className="text-foreground-muted">
          <T>Loading shared memory…</T>
        </Text>
      </View>
    );
  }

  return (
    <View className="gap-3 bg-grouped-card px-4 py-3">
      <AppTextInput
        accessibilityLabel={gt`Project shared memory`}
        className="min-h-28 text-base"
        multiline
        maxLength={BOT_PROJECT_MEMORY_MAX_CHARS}
        editable={props.canWrite && loaded && !saving}
        placeholder={gt`Project decisions, conventions, milestones, and risks…`}
        value={content}
        onChangeText={setContent}
        textAlignVertical="top"
      />
      <View className="flex-row items-center justify-between gap-2">
        <Text textRole="footnote" className="tabular-nums text-foreground-muted">
          {content.length}/{BOT_PROJECT_MEMORY_MAX_CHARS}
        </Text>
        <View className="flex-row items-center gap-2">
          {loadState === "error" ? (
            <Text textRole="footnote" className="text-danger-foreground">
              <T>Could not load.</T>
            </Text>
          ) : null}
          <Button
            size="compact"
            tone="secondary"
            label={gt`Clear`}
            disabled={!props.canWrite || !loaded || saving || content.length === 0}
            onPress={() => void save("")}
          />
          <Button
            size="compact"
            tone="primary"
            label={saving ? gt`Saving…` : gt`Save`}
            disabled={!props.canWrite || !loaded || saving}
            onPress={() => void save(content)}
          />
        </View>
      </View>
      {!props.canWrite ? (
        <Text textRole="footnote" className="text-foreground-muted">
          <T>You do not have permission to edit shared memory.</T>
        </Text>
      ) : null}
    </View>
  );
}

function ProjectSharedMemoryCard(props: {
  readonly target: SettingsTarget;
  readonly canWrite: boolean;
}) {
  const gt = useGT();
  const projects = useProjects().filter(
    (project) => project.environmentId === props.target.environmentId && project.archivedAt == null,
  );
  const [selectedProjectId, setSelectedProjectId] = useState<ProjectId | null>(null);
  const projectId =
    selectedProjectId !== null && projects.some((project) => project.id === selectedProjectId)
      ? selectedProjectId
      : (projects[0]?.id ?? null);
  return (
    <SettingsSection
      title={gt`Project shared memory`}
      footer={gt`Shared notes every Bot in this project can use. Personal Bot memory and SOUL stay separate from this shared project memory.`}
    >
      {projectId === null ? (
        <View className="bg-grouped-card px-4 py-3">
          <Text textRole="footnote" className="text-foreground-muted">
            <T>Add a project to edit its shared memory.</T>
          </Text>
        </View>
      ) : (
        <>
          {projects.length > 1 ? (
            <View className="flex-row flex-wrap gap-2 bg-grouped-card px-4 pt-3">
              {projects.map((project) => (
                <Chip
                  key={project.id}
                  label={projectTitle(project)}
                  size="small"
                  selected={project.id === projectId}
                  onPress={() => setSelectedProjectId(project.id)}
                />
              ))}
            </View>
          ) : null}
          <ProjectSharedMemoryEditor
            key={`${props.target.environmentId}:${projectId}`}
            environmentId={props.target.environmentId}
            projectId={projectId}
            canWrite={props.canWrite}
          />
        </>
      )}
    </SettingsSection>
  );
}

type MemoryScope = "global" | "project";

function BotEditor(props: {
  readonly target: SettingsTarget;
  readonly config: ServerConfig | null;
  readonly bot: CollaborationBotProfile;
  readonly projectId: ProjectId | null;
  readonly projects: ReadonlyArray<{
    readonly id: ProjectId;
    readonly title: string;
    readonly workspaceRoot: string;
  }>;
  readonly canWrite: boolean;
  readonly onCancel: () => void;
  readonly onSaveBot: (profile: CollaborationBotProfile) => Promise<boolean>;
}) {
  const gt = useGT();
  const { bot } = props;
  const getProfileContent = useAtomCommand(botMemoryEnvironment.getProfileContent, {
    reportFailure: false,
  });
  const updateProfileContent = useAtomCommand(botMemoryEnvironment.updateProfileContent, {
    reportFailure: false,
  });
  const [name, setName] = useState(bot.name);
  const [role, setRole] = useState(bot.role);
  const [roleKind, setRoleKind] = useState<BotRoleKind>(bot.roleKind);
  const [memoryMode, setMemoryMode] = useState<BotMemoryMode>(bot.memoryMode);
  const [modelBinding, setModelBinding] = useState<BotModelBinding>(bot.modelBinding);
  const [modelSelection, setModelSelection] = useState<ModelSelection | null>(bot.modelSelection);
  const [badgeText, setBadgeText] = useState(bot.avatar.badgeText ?? "");
  const [accentColor, setAccentColor] = useState(bot.avatar.accentColor ?? "");
  const [soul, setSoul] = useState("");
  const [globalMemory, setGlobalMemory] = useState("");
  const [projectMemory, setProjectMemory] = useState("");
  const [memoryScope, setMemoryScope] = useState<MemoryScope>("global");
  const [initialMemoryMode] = useState(() => bot.memoryMode);
  const [initialProjectId] = useState<ProjectId | null>(() =>
    props.projectId !== null && props.projects.some((project) => project.id === props.projectId)
      ? props.projectId
      : (props.projects[0]?.id ?? null),
  );
  const [memoryProjectId, setMemoryProjectId] = useState<ProjectId | null>(initialProjectId);
  const projectMemoryCacheRef = useRef(
    new Map<ProjectId, { readonly value: string; readonly dirty: boolean }>(),
  );
  const [soulLoadState, setSoulLoadState] = useState<"idle" | "loading" | "loaded" | "error">(
    "loading",
  );
  const [globalLoadState, setGlobalLoadState] = useState<"idle" | "loading" | "loaded" | "error">(
    initialMemoryMode === "persistent" ? "loading" : "idle",
  );
  const [projectLoadState, setProjectLoadState] = useState<"idle" | "loading" | "loaded" | "error">(
    initialMemoryMode === "persistent" ? "loading" : "idle",
  );
  const [memoryDirty, setMemoryDirty] = useState({
    soul: false,
    globalMemory: false,
    projectMemory: false,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const profileRequestSeq = useRef(0);
  const availableModels = buildModelOptions(props.config, modelSelection, undefined, null);
  const defaultModelSelection =
    props.config?.settings.collaboration.defaultPlanner ??
    props.config?.settings.collaboration.defaultWorker?.modelSelection ??
    availableModels[0]?.selection ??
    null;
  const requestProfileContent = (projectId: ProjectId | null) =>
    getProfileContent({
      environmentId: props.target.environmentId,
      input: {
        botId: bot.id,
        ...(projectId === null ? {} : { projectId }),
      },
    });
  const loadInitialProfileContent = useEffectEvent((projectId: ProjectId | null) =>
    requestProfileContent(projectId),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the Bot's saved SOUL and personal memory when the editor opens
  useEffect(() => {
    let cancelled = false;
    void loadInitialProfileContent(initialProjectId).then((result) => {
      if (cancelled) return;
      if (result._tag !== "Success") {
        setSoulLoadState("error");
        if (initialMemoryMode === "persistent") {
          setGlobalLoadState("error");
          setProjectLoadState("error");
        }
        setError(gt`Could not load this Bot's SOUL and memory.`);
        return;
      }
      setSoul(result.value.soul);
      setSoulLoadState("loaded");
      if (initialMemoryMode === "persistent") {
        if (initialProjectId !== null) {
          projectMemoryCacheRef.current.set(initialProjectId, {
            value: result.value.projectMemory,
            dirty: false,
          });
        }
        setGlobalMemory(result.value.globalMemory);
        setProjectMemory(result.value.projectMemory);
        setGlobalLoadState("loaded");
        setProjectLoadState("loaded");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [initialMemoryMode, initialProjectId, gt]);

  const updateSoul = (value: string) => {
    setSoul(value);
    setMemoryDirty((current) => (current.soul ? current : { ...current, soul: true }));
  };

  const updateGlobalMemory = (value: string) => {
    setGlobalMemory(value);
    setMemoryDirty((current) =>
      current.globalMemory ? current : { ...current, globalMemory: true },
    );
  };

  const updateProjectMemory = (value: string) => {
    setProjectMemory(value);
    setMemoryDirty((current) =>
      current.projectMemory ? current : { ...current, projectMemory: true },
    );
    if (memoryProjectId !== null) {
      projectMemoryCacheRef.current.set(memoryProjectId, { value, dirty: true });
    }
  };

  const loadPersonalMemory = () => {
    const requestId = profileRequestSeq.current + 1;
    profileRequestSeq.current = requestId;
    const preserveGlobal = memoryDirty.globalMemory;
    const preserveProject = memoryDirty.projectMemory;
    setGlobalLoadState("loading");
    setProjectLoadState("loading");
    void requestProfileContent(memoryProjectId).then((result) => {
      if (profileRequestSeq.current !== requestId) return;
      if (result._tag !== "Success") {
        setGlobalLoadState("error");
        setProjectLoadState("error");
        setError(gt`Could not load this Bot's SOUL and memory.`);
        return;
      }
      if (!preserveProject && memoryProjectId !== null) {
        projectMemoryCacheRef.current.set(memoryProjectId, {
          value: result.value.projectMemory,
          dirty: false,
        });
      }
      setError(null);
      if (!preserveGlobal) setGlobalMemory(result.value.globalMemory);
      if (!preserveProject) setProjectMemory(result.value.projectMemory);
      setGlobalLoadState("loaded");
      setProjectLoadState("loaded");
    });
  };

  const selectMemoryProject = (nextProjectId: ProjectId) => {
    if (nextProjectId === memoryProjectId) return;
    if (memoryProjectId !== null && (projectLoadState === "loaded" || memoryDirty.projectMemory)) {
      projectMemoryCacheRef.current.set(memoryProjectId, {
        value: projectMemory,
        dirty: memoryDirty.projectMemory,
      });
    }
    setMemoryProjectId(nextProjectId);
    const cached = projectMemoryCacheRef.current.get(nextProjectId);
    if (cached !== undefined) {
      setProjectMemory(cached.value);
      setMemoryDirty((current) => ({ ...current, projectMemory: cached.dirty }));
      setProjectLoadState("loaded");
      return;
    }
    setProjectMemory("");
    setMemoryDirty((current) => ({ ...current, projectMemory: false }));
    if (!personalMode) {
      projectMemoryCacheRef.current.set(nextProjectId, { value: "", dirty: false });
      setProjectLoadState("loaded");
      return;
    }
    const requestId = profileRequestSeq.current + 1;
    profileRequestSeq.current = requestId;
    setProjectLoadState("loading");
    void requestProfileContent(nextProjectId).then((result) => {
      if (profileRequestSeq.current !== requestId) return;
      if (result._tag !== "Success") {
        setProjectLoadState("error");
        setError(gt`Could not load project memory for this Bot.`);
        return;
      }
      projectMemoryCacheRef.current.set(nextProjectId, {
        value: result.value.projectMemory,
        dirty: false,
      });
      setError(null);
      setProjectMemory(result.value.projectMemory);
      setProjectLoadState("loaded");
    });
  };

  const handleMemoryModeChange = (mode: BotMemoryMode) => {
    if (mode === memoryMode) return;
    setMemoryMode(mode);
    if (mode === "persistent" && memoryMode === "ephemeral") {
      loadPersonalMemory();
    }
  };

  const personalMode = memoryMode === "persistent";
  const memoryLoading =
    soulLoadState === "loading" ||
    (personalMode && (globalLoadState === "loading" || projectLoadState === "loading"));
  const soulDisabled = !props.canWrite || saving || soulLoadState !== "loaded";
  const personalLocked = memoryMode === "ephemeral" || !props.canWrite || saving;
  const globalMemoryDisabled = personalLocked || globalLoadState !== "loaded";
  const projectMemoryDisabled =
    personalLocked || projectLoadState !== "loaded" || memoryProjectId === null;
  const trimmedBadge = badgeText.trim();
  const badgeProblem =
    trimmedBadge.length > 0 && !isValidBotBadgeText(trimmedBadge)
      ? gt`Badge text must be 1-2 visible characters.`
      : null;
  const accentProblem =
    accentColor.trim().length > 0 && !/^#[0-9a-fA-F]{6}$/.test(accentColor.trim())
      ? gt`Accent color must be a hex color such as #3b82f6.`
      : null;
  const modelProblem =
    modelBinding === "fixed" && modelSelection === null
      ? gt`Choose a model for a fixed-model Bot.`
      : null;
  const canSave =
    props.canWrite &&
    !saving &&
    !memoryLoading &&
    name.trim().length > 0 &&
    role.trim().length > 0 &&
    badgeProblem === null &&
    accentProblem === null &&
    modelProblem === null;

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    const { badgeText: _oldBadge, accentColor: _oldAccent, ...avatarBase } = bot.avatar;
    const avatar: BotAvatarConfig = {
      ...avatarBase,
      ...(trimmedBadge.length > 0 ? { badgeText: trimmedBadge } : {}),
      ...(accentColor.trim().length > 0 ? { accentColor: accentColor.trim().toLowerCase() } : {}),
    };
    const profile: CollaborationBotProfile = {
      ...bot,
      name: name.trim(),
      role: role.trim(),
      roleKind,
      memoryMode,
      modelBinding,
      modelSelection: modelBinding === "fixed" ? modelSelection : null,
      avatar,
      updatedAt: new Date().toISOString(),
    };
    const saved = await props.onSaveBot(profile);
    if (!saved) {
      setSaving(false);
      return;
    }
    const baseMemory: {
      botId: BotId;
      soul?: string;
      globalMemory?: string;
      projectId?: ProjectId;
      projectMemory?: string;
    } = { botId: bot.id };
    if (memoryDirty.soul && soulLoadState === "loaded") {
      baseMemory.soul = soul;
    }
    if (memoryMode === "persistent" && memoryDirty.globalMemory && globalLoadState === "loaded") {
      baseMemory.globalMemory = globalMemory;
    }
    const dirtyProjects = new Map<ProjectId, string>();
    if (
      memoryMode === "persistent" &&
      memoryDirty.projectMemory &&
      projectLoadState === "loaded" &&
      memoryProjectId !== null
    ) {
      projectMemoryCacheRef.current.set(memoryProjectId, {
        value: projectMemory,
        dirty: true,
      });
    }
    if (memoryMode === "persistent") {
      for (const [projectId, entry] of projectMemoryCacheRef.current) {
        if (entry.dirty) dirtyProjects.set(projectId, entry.value);
      }
    }
    const memoryWrites: Array<typeof baseMemory> = [];
    const projectEntries = [...dirtyProjects.entries()];
    if (projectEntries.length === 0) {
      if (baseMemory.soul !== undefined || baseMemory.globalMemory !== undefined) {
        memoryWrites.push(baseMemory);
      }
    } else {
      const [firstProjectId, firstProjectMemory] = projectEntries[0]!;
      memoryWrites.push({
        ...baseMemory,
        projectId: firstProjectId,
        projectMemory: firstProjectMemory,
      });
      for (const [projectId, projectMemory] of projectEntries.slice(1)) {
        memoryWrites.push({ botId: bot.id, projectId, projectMemory });
      }
    }
    if (memoryWrites.length === 0) {
      setSaving(false);
      props.onCancel();
      return;
    }
    for (const write of memoryWrites) {
      const result = await updateProfileContent({
        environmentId: props.target.environmentId,
        input: write,
      });
      if (result._tag !== "Success") {
        setSaving(false);
        setError(gt`Bot saved, but SOUL and memory were not.`);
        return;
      }
      if (write.soul !== undefined || write.globalMemory !== undefined) {
        setMemoryDirty((current) => ({
          ...current,
          ...(write.soul === undefined ? {} : { soul: false }),
          ...(write.globalMemory === undefined ? {} : { globalMemory: false }),
        }));
      }
      if (write.projectId !== undefined && write.projectMemory !== undefined) {
        projectMemoryCacheRef.current.set(write.projectId, {
          value: write.projectMemory,
          dirty: false,
        });
        if (write.projectId === memoryProjectId) {
          setMemoryDirty((current) => ({ ...current, projectMemory: false }));
        }
      }
    }
    setSaving(false);
    setError(null);
    props.onCancel();
  };

  return (
    <View className="gap-4">
      <SettingsSection title={gt`Edit Bot`}>
        <View className="gap-3 bg-grouped-card px-4 py-3">
          <View className="gap-1.5">
            <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
              <T>Name</T>
            </Text>
            <AppTextInput
              accessibilityLabel={gt`Bot name`}
              maxLength={32}
              editable={props.canWrite}
              value={name}
              onChangeText={setName}
            />
          </View>
          <View className="gap-1.5">
            <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
              <T>Role</T>
            </Text>
            <AppTextInput
              accessibilityLabel={gt`Bot role`}
              maxLength={48}
              editable={props.canWrite}
              value={role}
              onChangeText={setRole}
            />
          </View>
          <View className="gap-1.5">
            <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
              <T>Role kind</T>
            </Text>
            <View className="flex-row flex-wrap gap-2">
              {ROLE_KIND_OPTIONS.map((option) => (
                <Chip
                  key={option}
                  label={roleKindLabel(option, gt)}
                  size="small"
                  selected={roleKind === option}
                  disabled={!props.canWrite}
                  onPress={() => setRoleKind(option)}
                />
              ))}
            </View>
          </View>
          <View className="gap-1.5">
            <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
              <T>Model binding</T>
            </Text>
            <View className="flex-row flex-wrap gap-2">
              <Chip
                label={gt`Auto dispatch`}
                size="small"
                selected={modelBinding === "auto"}
                disabled={!props.canWrite}
                onPress={() => {
                  setModelPickerOpen(false);
                  setModelBinding("auto");
                }}
              />
              <Chip
                label={gt`Fixed model`}
                size="small"
                selected={modelBinding === "fixed"}
                disabled={
                  !props.canWrite || (modelSelection === null && defaultModelSelection === null)
                }
                onPress={() => {
                  if (modelSelection === null) setModelSelection(defaultModelSelection);
                  setModelBinding("fixed");
                }}
              />
            </View>
            {modelBinding === "fixed" ? (
              <View className="gap-2">
                <View className="flex-row items-center justify-between gap-2">
                  <Text textRole="footnote" className="min-w-0 flex-1 text-foreground-muted">
                    {modelSelection
                      ? (() => {
                          const matched = availableModels.find(
                            (option) =>
                              option.selection.instanceId === modelSelection.instanceId &&
                              option.selection.model === modelSelection.model,
                          );
                          return matched
                            ? `${matched.providerLabel} · ${matched.label}`
                            : `${modelSelection.instanceId} · ${modelSelection.model}`;
                        })()
                      : gt`Choose a model in a thread picker first.`}
                  </Text>
                  {availableModels.length > 0 && props.canWrite ? (
                    <Chip
                      label={gt`Choose model`}
                      size="small"
                      selected={modelPickerOpen}
                      onPress={() => setModelPickerOpen((open) => !open)}
                    />
                  ) : null}
                </View>
                {modelPickerOpen && availableModels.length > 0 ? (
                  <View className="flex-row flex-wrap gap-1.5">
                    {availableModels.map((option) => {
                      const selected =
                        modelSelection?.instanceId === option.selection.instanceId &&
                        modelSelection.model === option.selection.model;
                      return (
                        <Chip
                          key={option.key}
                          label={`${option.providerLabel} · ${option.shortName ?? option.label}`}
                          size="small"
                          selected={selected}
                          disabled={!props.canWrite}
                          onPress={() => {
                            setModelSelection(option.selection);
                            setModelPickerOpen(false);
                          }}
                        />
                      );
                    })}
                  </View>
                ) : null}
              </View>
            ) : (
              <Text textRole="footnote" className="text-foreground-muted">
                <T>Auto dispatch chooses a model and effort for each task.</T>
              </Text>
            )}
          </View>
          <View className="gap-1.5">
            <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
              <T>Long-term memory</T>
            </Text>
            <View className="flex-row flex-wrap gap-2">
              {MEMORY_MODE_OPTIONS.map((option) => (
                <Chip
                  key={option}
                  label={memoryModeLabel(option, gt)}
                  size="small"
                  selected={memoryMode === option}
                  disabled={!props.canWrite}
                  onPress={() => handleMemoryModeChange(option)}
                />
              ))}
            </View>
          </View>
          <View className="flex-row gap-3">
            <View className="min-w-0 flex-1 gap-1.5">
              <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
                <T>Badge text</T>
              </Text>
              <AppTextInput
                accessibilityLabel={gt`Badge text`}
                maxLength={16}
                editable={props.canWrite}
                placeholder={gt`1-2 characters`}
                value={badgeText}
                onChangeText={setBadgeText}
              />
            </View>
            <View className="min-w-0 flex-1 gap-1.5">
              <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
                <T>Accent color</T>
              </Text>
              <AppTextInput
                accessibilityLabel={gt`Accent color`}
                maxLength={7}
                editable={props.canWrite}
                placeholder={gt`#3b82f6`}
                autoCapitalize="none"
                autoCorrect={false}
                value={accentColor}
                onChangeText={setAccentColor}
              />
            </View>
          </View>
          {badgeProblem ? (
            <Text textRole="footnote" className="text-danger-foreground">
              {badgeProblem}
            </Text>
          ) : null}
          {accentProblem ? (
            <Text textRole="footnote" className="text-danger-foreground">
              {accentProblem}
            </Text>
          ) : null}
        </View>
      </SettingsSection>
      <SettingsSection
        title={gt`SOUL and personal memory`}
        footer={
          memoryMode === "ephemeral"
            ? gt`Ephemeral Bots cannot store personal memory. Their SOUL still applies to every thread.`
            : undefined
        }
      >
        <View className="gap-3 bg-grouped-card px-4 py-3">
          <View className="flex-row items-center justify-between gap-2">
            <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
              <T>SOUL</T>
            </Text>
            <Text textRole="footnote" className="tabular-nums text-foreground-muted">
              {soul.length}/{BOT_SOUL_MAX_CHARS}
            </Text>
          </View>
          <AppTextInput
            accessibilityLabel={gt`Bot SOUL`}
            className="min-h-24 text-base"
            multiline
            maxLength={BOT_SOUL_MAX_CHARS}
            editable={!soulDisabled}
            textAlignVertical="top"
            value={soul}
            onChangeText={updateSoul}
          />
          <View className="flex-row items-center justify-between gap-2">
            <View className="flex-row gap-2">
              <Chip
                label={gt`Global`}
                size="small"
                selected={memoryScope === "global"}
                disabled={personalLocked}
                onPress={() => setMemoryScope("global")}
              />
              <Chip
                label={gt`Project`}
                size="small"
                selected={memoryScope === "project"}
                disabled={personalLocked || props.projects.length === 0}
                onPress={() => setMemoryScope("project")}
              />
            </View>
            <Button
              size="compact"
              tone="text"
              label={gt`Clear`}
              disabled={memoryScope === "global" ? globalMemoryDisabled : projectMemoryDisabled}
              onPress={() =>
                memoryScope === "global" ? updateGlobalMemory("") : updateProjectMemory("")
              }
            />
          </View>
          {props.projects.length === 0 ? (
            <Text textRole="footnote" className="text-foreground-muted">
              <T>Add a project to edit project memory.</T>
            </Text>
          ) : null}
          {memoryScope === "project" && props.projects.length > 0 ? (
            <View className="gap-1.5">
              <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
                <T>Project</T>
              </Text>
              <View className="flex-row flex-wrap gap-2">
                {props.projects.map((project) => (
                  <Chip
                    key={project.id}
                    label={projectTitle(project)}
                    size="small"
                    selected={memoryProjectId === project.id}
                    disabled={personalLocked || projectLoadState === "loading"}
                    onPress={() => selectMemoryProject(project.id)}
                  />
                ))}
              </View>
            </View>
          ) : null}
          <View className="flex-row items-center justify-between gap-2">
            <Text textRole="footnote" className="text-foreground-muted">
              {memoryScope === "global" ? (
                <T>Global personal memory</T>
              ) : (
                <T>Project personal memory</T>
              )}
            </Text>
            <Text textRole="footnote" className="tabular-nums text-foreground-muted">
              {(memoryScope === "global" ? globalMemory : projectMemory).length}/
              {BOT_MEMORY_MAX_CHARS}
            </Text>
          </View>
          <AppTextInput
            accessibilityLabel={
              memoryScope === "global" ? gt`Global personal memory` : gt`Project personal memory`
            }
            className="min-h-20 text-base"
            multiline
            maxLength={BOT_MEMORY_MAX_CHARS}
            editable={memoryScope === "global" ? !globalMemoryDisabled : !projectMemoryDisabled}
            textAlignVertical="top"
            placeholder={gt`What this Bot should remember across threads…`}
            value={memoryScope === "global" ? globalMemory : projectMemory}
            onChangeText={memoryScope === "global" ? updateGlobalMemory : updateProjectMemory}
          />
        </View>
      </SettingsSection>
      {error ? (
        <Text accessibilityRole="alert" textRole="footnote" className="px-2 text-danger-foreground">
          {error}
        </Text>
      ) : null}
      {!props.canWrite ? (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          <T>You do not have permission to edit this Bot.</T>
        </Text>
      ) : null}
      <View className="flex-row gap-2">
        <Button tone="secondary" label={gt`Cancel`} disabled={saving} onPress={props.onCancel} />
        <Button
          tone="primary"
          label={saving ? gt`Saving…` : gt`Save Bot`}
          disabled={!canSave}
          onPress={() => void save()}
        />
      </View>
    </View>
  );
}

export function EnvironmentCollaborationBots(props: {
  readonly target: SettingsTarget;
  readonly config: ServerConfig | null;
}) {
  const gt = useGT();
  const config = props.config;
  const { canWrite, canWriteBot, canWriteChatAvatarSize, writeBots, writeChatAvatarSize } =
    useBotSettingsWriter(props.target, config);
  const projects = useProjects().filter(
    (project) => project.environmentId === props.target.environmentId && project.archivedAt == null,
  );
  const bots = Object.values(config?.settings.collaboration.bots ?? {}).sort(
    (left, right) =>
      Number(right.favorited) - Number(left.favorited) || left.name.localeCompare(right.name),
  );
  const providersById = new Map(
    (config?.providers ?? []).map((provider) => [String(provider.instanceId), provider]),
  );
  const badges = new Map(
    resolveBotAutoBadges(
      bots.map((bot) => {
        const provider = bot.modelSelection
          ? providersById.get(String(bot.modelSelection.instanceId))
          : undefined;
        return {
          id: bot.id,
          avatar: bot.avatar,
          model: bot.modelSelection?.model ?? null,
          driver:
            provider?.driver ??
            (bot.modelSelection
              ? (config?.settings.providerInstances[bot.modelSelection.instanceId]?.driver ?? null)
              : null),
        };
      }),
    ).map((entry) => [entry.id, entry.badgeText] as const),
  );
  const [editingBotId, setEditingBotId] = useState<BotId | null>(null);
  const editingBot =
    editingBotId === null ? undefined : config?.settings.collaboration.bots[editingBotId];
  const fixedProjectId = projects[0]?.id ?? null;
  const botChatAvatarSize = config?.settings.collaboration.botChatAvatarSize ?? "md";
  const chatAvatarSizeLabels: Record<BotChatAvatarSize, string> = {
    sm: gt`Small`,
    md: gt`Medium`,
    lg: gt`Large`,
    xl: gt`Extra large`,
  };
  const previewBot = bots.find((bot) => bot.enabled);
  const previewProvider = previewBot?.modelSelection
    ? providersById.get(String(previewBot.modelSelection.instanceId))
    : undefined;
  const previewDriver =
    previewProvider?.driver ??
    (previewBot?.modelSelection
      ? config?.settings.providerInstances[previewBot.modelSelection.instanceId]?.driver
      : undefined) ??
    null;

  const patchBot = (bot: CollaborationBotProfile, change: Partial<CollaborationBotProfile>) => {
    if (!canWriteBot(bot.id)) return;
    void writeBots({
      [bot.id]: { ...bot, ...change, updatedAt: new Date().toISOString() },
    });
  };

  if (editingBot) {
    return (
      <BotEditor
        key={editingBot.id}
        target={props.target}
        config={config}
        bot={editingBot}
        projectId={fixedProjectId}
        projects={projects}
        canWrite={canWriteBot(editingBot.id)}
        onCancel={() => setEditingBotId(null)}
        onSaveBot={(profile) => writeBots({ [profile.id]: profile })}
      />
    );
  }

  return (
    <>
      <ProjectSharedMemoryCard target={props.target} canWrite={canWrite} />
      <SettingsSection
        title={gt`Bots`}
        footer={gt`Define AI teammates with their own role, model, avatar, SOUL, and memory. Bots can share the same model.`}
      >
        <View className="gap-3 border-b border-border-subtle bg-grouped-card px-4 py-3">
          <View className="flex-row items-start justify-between gap-3">
            <View className="min-w-0 flex-1 gap-0.5">
              <Text textRole="body" className="font-t3-medium text-foreground">
                <T>Chat avatar size</T>
              </Text>
              <Text textRole="footnote" className="text-foreground-muted">
                <T>How large Bot avatars appear next to replies in chat timelines.</T>
              </Text>
            </View>
            <BotAvatar
              environmentId={props.target.environmentId}
              {...(previewBot
                ? {
                    avatar: previewBot.avatar,
                    model: previewBot.modelSelection?.model,
                    driver: previewDriver,
                    badgeText: badges.get(previewBot.id) ?? undefined,
                    provider: previewProvider
                      ? {
                          driver: previewProvider.driver,
                          iconUrl: previewProvider.iconUrl,
                          displayName: previewProvider.displayName,
                          accentColor: previewProvider.accentColor,
                        }
                      : null,
                  }
                : { avatar: CLAUDE_PRESET_AVATAR })}
              size={botAvatarPixelSizeForChat(botChatAvatarSize)}
            />
          </View>
          <View className="flex-row flex-wrap gap-2">
            {CHAT_AVATAR_SIZE_OPTIONS.map((size) => (
              <Chip
                key={size}
                label={chatAvatarSizeLabels[size]}
                selected={botChatAvatarSize === size}
                disabled={!canWriteChatAvatarSize}
                onPress={() => {
                  if (botChatAvatarSize !== size) void writeChatAvatarSize(size);
                }}
              />
            ))}
          </View>
        </View>
        {bots.length === 0 ? (
          <View className="bg-grouped-card px-4 py-3">
            <Text textRole="footnote" className="text-foreground-muted">
              <T>No Bots yet. Add Bots from web or desktop settings.</T>
            </Text>
          </View>
        ) : (
          bots.map((bot, index) => {
            const provider = bot.modelSelection
              ? providersById.get(String(bot.modelSelection.instanceId))
              : undefined;
            const driver =
              provider?.driver ??
              (bot.modelSelection
                ? config?.settings.providerInstances[bot.modelSelection.instanceId]?.driver
                : undefined) ??
              null;
            const modelLabel = bot.modelSelection
              ? (provider?.models.find((model) => model.slug === bot.modelSelection?.model)?.name ??
                bot.modelSelection.model)
              : undefined;
            return (
              <View
                key={bot.id}
                className={index > 0 ? "border-t border-border-subtle" : undefined}
              >
                <BotListRow
                  environmentId={props.target.environmentId}
                  bot={bot}
                  badgeText={badges.get(bot.id) ?? null}
                  modelLabel={modelLabel}
                  driver={driver}
                  provider={
                    provider
                      ? {
                          driver: provider.driver,
                          iconUrl: provider.iconUrl,
                          displayName: provider.displayName,
                          accentColor: provider.accentColor,
                        }
                      : null
                  }
                  canWrite={canWriteBot(bot.id)}
                  onToggleFavorite={() => patchBot(bot, { favorited: !bot.favorited })}
                  onToggleEnabled={() => patchBot(bot, { enabled: !bot.enabled })}
                  onEdit={() => setEditingBotId(bot.id)}
                />
              </View>
            );
          })
        )}
        {bots.length >= MAX_COLLABORATION_BOTS ? (
          <View className="bg-grouped-card px-4 py-3">
            <Text textRole="footnote" className="text-foreground-muted">
              <T>Maximum Bots reached.</T>
            </Text>
          </View>
        ) : null}
      </SettingsSection>
    </>
  );
}
