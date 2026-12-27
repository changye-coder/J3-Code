import {
  BOT_AVATAR_CUSTOM_DATA_URL_MAX_CHARS,
  BOT_AVATAR_PRESET_IDS,
  BOT_ID_MAX_LENGTH,
  BOT_MEMORY_MAX_CHARS,
  BOT_PROJECT_MEMORY_MAX_CHARS,
  BOT_SOUL_MAX_CHARS,
  isValidBotBadgeText,
  MAX_COLLABORATION_BOTS,
  type BotAvatarConfig,
  type BotAvatarMode,
  type BotAvatarPresetId,
  type BotChatAvatarSize,
  type BotId,
  type BotMemoryMode,
  type BotModelBinding,
  type BotRoleKind,
  type CollaborationBotProfile,
  type CollaborationBots,
} from "@t3tools/contracts/bot";
import { isManagedSettingPath, type ManagedPolicySummary } from "@t3tools/contracts/managedPolicy";
import { type EnvironmentId, type ProjectId } from "@t3tools/contracts/baseSchemas";
import { type ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  BOT_MODEL_TEMPERAMENT_HINTS,
  BOT_ROLE_TEMPLATES,
  isBotAvatarServerPath,
  resolveBotAvatarPreset,
  type BotRoleTemplate,
} from "@t3tools/shared/botAvatars";
import { createModelSelection, pickModelSelection } from "@t3tools/shared/model";
import { T, msg, useGT, useMessages } from "gt-react";
import {
  BotIcon,
  PencilIcon,
  PlusIcon,
  StarIcon,
  Trash2Icon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";

import { BOT_AVATAR_PRESET_URLS } from "~/assets/botAvatars";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "~/hooks/useSettings";
import { getAppModelOptionsForInstance } from "~/modelSelection";
import { NO_PROVIDER_MODEL_SELECTION, type ProviderInstanceEntry } from "~/providerInstances";
import { botMemoryEnvironment } from "~/state/botMemory";
import { useProjects } from "~/state/entities";
import { useAtomCommand } from "~/state/use-atom-command";
import { BotAvatar, botAvatarSizeForChat } from "../BotAvatar";
import {
  botAvatarModel,
  botAvatarProviderFromEntry,
  normalizeBotAccentColor,
  resolveBotProfileBadges,
} from "../botDisplay";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { TraitsPicker } from "../chat/TraitsPicker";
import {
  AlertDialog,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { SettingsRow, SettingsSection, SETTINGS_PICKER_TRIGGER_CLASSNAME } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const BOT_ID_PATTERN = /^(?!__proto__$|constructor$|prototype$)[a-z0-9][a-z0-9_-]*$/;
const MAX_AVATAR_UPLOAD_BYTES = 2 * 1024 * 1024;
const MAX_AVATAR_DATA_URL_BYTES = 48 * 1024;
const AVATAR_TARGET_SIZES = [96, 64, 48] as const;
const AVATAR_WEBP_QUALITIES = [0.9, 0.8, 0.7] as const;
const AVATAR_DATA_URL_PATTERN = /^data:image\/(?:png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

function renderRoleKindLabel(kind: BotRoleKind) {
  if (kind === "lead") return <T>Lead</T>;
  if (kind === "worker") return <T>Worker</T>;
  return <T>Lead or worker</T>;
}

function renderAvatarModeLabel(mode: BotAvatarMode) {
  if (mode === "preset") return <T>Preset</T>;
  if (mode === "custom") return <T>Custom upload</T>;
  return <T>Model default</T>;
}

function renderMemoryModeLabel(mode: BotMemoryMode) {
  return mode === "ephemeral" ? <T>Ephemeral</T> : <T>Persistent</T>;
}

type MemoryScope = "global" | "project";

interface BotDraftMemory {
  readonly soul: string;
  readonly globalMemory: string;
  readonly projectMemory: string;
}

interface BotDraft {
  readonly name: string;
  readonly id: string;
  readonly idTouched: boolean;
  readonly role: string;
  readonly roleKind: BotRoleKind;
  readonly enabled: boolean;
  readonly favorited: boolean;
  readonly modelBinding: BotModelBinding;
  readonly modelSelection: ModelSelection | null;
  readonly memoryMode: BotMemoryMode;
  readonly avatarMode: BotAvatarMode;
  readonly avatarPresetId: BotAvatarPresetId | undefined;
  readonly customAvatarDataUrl: string | undefined;
  readonly badgeText: string;
  readonly accentColor: string;
  readonly specialties: ReadonlyArray<string>;
  readonly mountedSkills: ReadonlyArray<string>;
  readonly specialtyInput: string;
  readonly skillInput: string;
  readonly memory: BotDraftMemory;
  readonly memoryScope: MemoryScope;
  readonly memoryProjectId: ProjectId | null;
}

type EditorSession =
  | { readonly kind: "create"; readonly template: BotRoleTemplate | null }
  | { readonly kind: "edit"; readonly botId: BotId };

function slugifyBotId(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, BOT_ID_MAX_LENGTH);
  return slug.length > 0 && BOT_ID_PATTERN.test(slug) ? slug : "bot";
}

function uniqueBotId(name: string, bots: CollaborationBots): string {
  const base = slugifyBotId(name);
  if (!Object.hasOwn(bots, base)) return base;
  for (let suffix = 2; suffix < 1000; suffix += 1) {
    const candidate = `${base.slice(0, BOT_ID_MAX_LENGTH - String(suffix).length - 1)}-${suffix}`;
    if (!Object.hasOwn(bots, candidate)) return candidate;
  }
  return base;
}

function badgeTextInvalid(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length > 0 && !isValidBotBadgeText(trimmed);
}

function accentColorInvalid(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length > 0 && normalizeBotAccentColor(trimmed) === null;
}

function dataUrlByteLength(dataUrl: string): number {
  const comma = dataUrl.indexOf(",");
  if (comma === -1) return Number.POSITIVE_INFINITY;
  const base64 = dataUrl.slice(comma + 1);
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

function validCustomAvatarDataUrl(dataUrl: string): string | null {
  if (
    dataUrl.length > BOT_AVATAR_CUSTOM_DATA_URL_MAX_CHARS ||
    !AVATAR_DATA_URL_PATTERN.test(dataUrl) ||
    dataUrlByteLength(dataUrl) > MAX_AVATAR_DATA_URL_BYTES
  ) {
    return null;
  }
  return dataUrl;
}

function decodeImage(objectUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not decode the selected image."));
    image.src = objectUrl;
  });
}

async function rasterizeBotAvatarFile(file: File): Promise<string> {
  if (file.size > MAX_AVATAR_UPLOAD_BYTES) {
    throw new Error("Image file is too large (max 2 MB).");
  }
  const objectUrl = URL.createObjectURL(file);
  return decodeImage(objectUrl)
    .then((image) => {
      const sourceWidth = image.naturalWidth || image.width;
      const sourceHeight = image.naturalHeight || image.height;
      if (sourceWidth <= 0 || sourceHeight <= 0) {
        throw new Error("Image has empty dimensions.");
      }
      const cropSize = Math.min(sourceWidth, sourceHeight);
      const cropX = Math.floor((sourceWidth - cropSize) / 2);
      const cropY = Math.floor((sourceHeight - cropSize) / 2);
      for (const size of AVATAR_TARGET_SIZES) {
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const context = canvas.getContext("2d");
        if (context === null) throw new Error("Canvas rendering is unavailable.");
        context.clearRect(0, 0, size, size);
        context.drawImage(image, cropX, cropY, cropSize, cropSize, 0, 0, size, size);
        const encodedCandidates = [
          ...AVATAR_WEBP_QUALITIES.map((quality) => canvas.toDataURL("image/webp", quality)),
          canvas.toDataURL("image/png"),
        ];
        for (const encoded of encodedCandidates) {
          const validated = validCustomAvatarDataUrl(encoded);
          if (validated !== null) return validated;
        }
      }
      throw new Error("Processed avatar exceeded the 48 KB limit.");
    })
    .finally(() => URL.revokeObjectURL(objectUrl));
}

function avatarConfigFromDraft(draft: BotDraft): BotAvatarConfig {
  const badgeText = draft.badgeText.trim();
  const accentColor = normalizeBotAccentColor(draft.accentColor);
  return {
    mode: draft.avatarMode,
    ...(draft.avatarMode === "preset" && draft.avatarPresetId !== undefined
      ? { presetId: draft.avatarPresetId }
      : {}),
    ...(draft.avatarMode === "custom" && draft.customAvatarDataUrl !== undefined
      ? isBotAvatarServerPath(draft.customAvatarDataUrl)
        ? { customAvatarPath: draft.customAvatarDataUrl }
        : { customDataUrl: draft.customAvatarDataUrl }
      : {}),
    ...(badgeText.length > 0 && !badgeTextInvalid(badgeText) ? { badgeText } : {}),
    ...(accentColor !== null ? { accentColor } : {}),
  };
}

function draftFromProfile(bot: CollaborationBotProfile): BotDraft {
  return {
    name: bot.name,
    id: bot.id,
    idTouched: true,
    role: bot.role,
    roleKind: bot.roleKind,
    enabled: bot.enabled,
    favorited: bot.favorited,
    modelBinding: bot.modelBinding,
    modelSelection: bot.modelSelection,
    memoryMode: bot.memoryMode,
    avatarMode: bot.avatar.mode,
    avatarPresetId: bot.avatar.presetId,
    customAvatarDataUrl: bot.avatar.customAvatarPath ?? bot.avatar.customDataUrl,
    badgeText: bot.avatar.badgeText ?? "",
    accentColor: bot.avatar.accentColor ?? "",
    specialties: bot.specialties,
    mountedSkills: bot.mountedSkills,
    specialtyInput: "",
    skillInput: "",
    memory: { soul: "", globalMemory: "", projectMemory: "" },
    memoryScope: "global",
    memoryProjectId: null,
  };
}

function localizedRoleTemplate(
  template: BotRoleTemplate,
  gt: ReturnType<typeof useGT>,
): { readonly name: string; readonly role: string } {
  switch (template.id) {
    case "lead":
      return { name: gt`Lead`, role: gt`Project lead` };
    case "engineer":
      return { name: gt`Engineer`, role: gt`Implementation` };
    case "reviewer":
      return { name: gt`Reviewer`, role: gt`Independent reviewer` };
    case "helper":
      return { name: gt`Helper`, role: gt`Ephemeral helper` };
  }
}

function draftFromTemplate(
  template: BotRoleTemplate | null,
  bots: CollaborationBots,
  defaultModel: ModelSelection | null,
  localized?: { readonly name: string; readonly role: string },
): BotDraft {
  const name = template ? (localized?.name ?? template.defaultName) : "";
  return {
    name,
    id: uniqueBotId(template ? template.id : "bot", bots),
    idTouched: false,
    role: template ? (localized?.role ?? template.role) : "",
    roleKind: template?.roleKind ?? "both",
    enabled: true,
    favorited: false,
    modelBinding: template?.modelBinding ?? "auto",
    modelSelection: template?.modelBinding === "fixed" ? defaultModel : null,
    memoryMode: template?.memoryMode ?? "persistent",
    avatarMode: "model",
    avatarPresetId: undefined,
    customAvatarDataUrl: undefined,
    badgeText: "",
    accentColor: "",
    specialties: template?.specialties ?? [],
    mountedSkills: template?.mountedSkills ?? [],
    specialtyInput: "",
    skillInput: "",
    memory: {
      soul: template?.soulDraft ?? "",
      globalMemory: "",
      projectMemory: "",
    },
    memoryScope: "global",
    memoryProjectId: null,
  };
}

function profileFromDraft(
  draft: BotDraft,
  existing: CollaborationBotProfile | undefined,
  updatedAt: string,
): CollaborationBotProfile {
  return {
    id: draft.id.trim() as BotId,
    name: draft.name.trim(),
    role: draft.role.trim(),
    roleKind: draft.roleKind,
    enabled: draft.enabled,
    favorited: draft.favorited,
    modelBinding: draft.modelBinding,
    modelSelection: draft.modelBinding === "fixed" ? draft.modelSelection : null,
    memoryMode: draft.memoryMode,
    avatar: avatarConfigFromDraft(draft),
    specialties: draft.specialties,
    mountedSkills: draft.mountedSkills,
    ...(existing?.defaultIsolation ? { defaultIsolation: existing.defaultIsolation } : {}),
    updatedAt,
  };
}

function projectLabel(project: { readonly title: string; readonly workspaceRoot: string }): string {
  return project.title.trim() || project.workspaceRoot;
}

function TagListEditor(props: {
  readonly label: string;
  readonly tags: ReadonlyArray<string>;
  readonly inputValue: string;
  readonly max: number;
  readonly maxLength: number;
  readonly placeholder: string;
  readonly disabled: boolean;
  readonly inputLabel: string;
  readonly addLabel: string;
  readonly onInputChange: (value: string) => void;
  readonly onAdd: (value: string) => void;
  readonly onRemove: (tag: string) => void;
}) {
  const gt = useGT();
  const inputId = useId();
  const canAdd =
    !props.disabled &&
    props.tags.length < props.max &&
    props.inputValue.trim().length > 0 &&
    !props.tags.includes(props.inputValue.trim());
  return (
    <div className="grid gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <Label htmlFor={inputId}>{props.label}</Label>
        <span className="text-xs text-muted-foreground">
          {props.tags.length}/{props.max}
        </span>
      </div>
      {props.tags.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {props.tags.map((tag) => (
            <Button
              key={tag}
              size="micro"
              variant="secondary"
              disabled={props.disabled}
              aria-label={`${gt`Remove`} ${tag}`}
              onClick={() => props.onRemove(tag)}
            >
              {tag}
              <XIcon />
            </Button>
          ))}
        </div>
      ) : null}
      <div className="flex gap-1.5">
        <Input
          id={inputId}
          aria-label={props.inputLabel}
          value={props.inputValue}
          maxLength={props.maxLength}
          disabled={props.disabled || props.tags.length >= props.max}
          placeholder={props.placeholder}
          onChange={(event) => props.onInputChange(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.nativeEvent.isComposing &&
              event.keyCode !== 229 &&
              canAdd
            ) {
              event.preventDefault();
              props.onAdd(props.inputValue.trim());
            }
          }}
        />
        <Button
          size="sm"
          variant="outline"
          disabled={!canAdd}
          onClick={() => props.onAdd(props.inputValue.trim())}
        >
          <PlusIcon />
          {props.addLabel}
        </Button>
      </div>
    </div>
  );
}

function ProjectSharedMemoryEditor(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly canWrite: boolean;
}) {
  const gt = useGT();
  const [content, setContent] = useState("");
  const [loadState, setLoadState] = useState<"loading" | "loaded" | "error">("loading");
  const [saving, setSaving] = useState(false);
  const requestSeq = useRef(0);
  const getProjectMemory = useAtomCommand(botMemoryEnvironment.getProjectMemory, {
    reportFailure: false,
  });
  const updateProjectMemory = useAtomCommand(botMemoryEnvironment.updateProjectMemory, {
    reportFailure: false,
  });
  const fetchProjectMemory = useEffectEvent(() =>
    getProjectMemory({
      environmentId: props.environmentId,
      input: { projectId: props.projectId },
    }),
  );

  // The editor is keyed by (environmentId, projectId), so a project switch starts from a fresh
  // loading state and stale responses are ignored by the request token.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads shared memory from the active environment project
  useEffect(() => {
    const requestId = requestSeq.current + 1;
    requestSeq.current = requestId;
    void fetchProjectMemory().then((result) => {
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
    if (props.projectId === null || !props.canWrite || !loaded || saving) return;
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
    toastManager.add({
      type: "error",
      title: gt`Could not save project shared memory`,
      description: gt`Try again after reconnecting.`,
    });
  };

  return (
    <>
      <Textarea
        aria-label={gt`Project shared memory`}
        value={content}
        maxLength={BOT_PROJECT_MEMORY_MAX_CHARS}
        rows={6}
        disabled={!props.canWrite || !loaded || saving}
        placeholder={gt`Project decisions, conventions, milestones, and risks…`}
        onChange={(event) => setContent(event.target.value)}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs tabular-nums text-muted-foreground">
          {content.length}/{BOT_PROJECT_MEMORY_MAX_CHARS}
        </span>
        <div className="flex items-center gap-2">
          {loadState === "error" ? (
            <span className="text-xs text-destructive-foreground">
              <T>Could not load shared memory.</T>
            </span>
          ) : null}
          {!props.canWrite ? (
            <span className="text-xs text-muted-foreground">
              <T>You do not have permission to edit shared memory.</T>
            </span>
          ) : null}
          <Button
            size="sm"
            variant="outline"
            disabled={!props.canWrite || !loaded || saving || content.length === 0}
            onClick={() => void save("")}
          >
            <T>Clear</T>
          </Button>
          <Button
            size="sm"
            disabled={!props.canWrite || !loaded || saving}
            onClick={() => void save(content)}
          >
            {saving ? <T>Saving…</T> : <T>Save</T>}
          </Button>
        </div>
      </div>
    </>
  );
}

function ProjectSharedMemorySection(props: {
  readonly environmentId: EnvironmentId;
  readonly canWrite: boolean;
  readonly selectedProjectId: ProjectId | null;
  readonly onSelectProject: (projectId: ProjectId) => void;
}) {
  const gt = useGT();
  const setting = useSearchableSetting();
  const projects = useProjects().filter(
    (project) => project.environmentId === props.environmentId && project.archivedAt == null,
  );
  const projectId =
    props.selectedProjectId !== null &&
    projects.some((project) => project.id === props.selectedProjectId)
      ? props.selectedProjectId
      : (projects[0]?.id ?? null);

  return (
    <SettingsSection
      id={setting("collaboration-project-memory").id}
      title={setting("collaboration-project-memory").title}
      description={gt`Shared notes every Bot in this project can use. Personal Bot memory and SOUL stay separate from this shared project memory.`}
    >
      {projects.length === 0 ? (
        <p className="px-4 py-4 text-xs text-muted-foreground">
          <T>Add a project to edit its shared memory.</T>
        </p>
      ) : (
        <div className="grid gap-2 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <Label htmlFor="bot-project-shared-memory-project">
              <T>Project</T>
            </Label>
            <Select
              value={projectId}
              onValueChange={(value) => {
                if (value !== null) props.onSelectProject(value);
              }}
            >
              <SelectTrigger
                id="bot-project-shared-memory-project"
                size="sm"
                aria-label={gt`Shared memory project`}
                className="w-full sm:w-64"
              >
                <SelectValue>
                  {(value: ProjectId | null) => {
                    const project = projects.find((entry) => entry.id === value);
                    return project ? projectLabel(project) : gt`Select a project`;
                  }}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="start" alignItemWithTrigger={false}>
                {projects.map((project) => (
                  <SelectItem key={project.id} value={project.id}>
                    {projectLabel(project)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            {!props.canWrite ? (
              <Badge variant="outline" size="sm">
                <T>Read only</T>
              </Badge>
            ) : null}
          </div>
          {projectId === null ? null : (
            <ProjectSharedMemoryEditor
              key={`${props.environmentId}:${projectId}`}
              environmentId={props.environmentId}
              projectId={projectId}
              canWrite={props.canWrite}
            />
          )}
        </div>
      )}
    </SettingsSection>
  );
}

function BotEditorDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly session: EditorSession;
  readonly bots: CollaborationBots;
  readonly entries: ReadonlyArray<ProviderInstanceEntry>;
  readonly projects: ReadonlyArray<{
    readonly id: ProjectId;
    readonly title: string;
    readonly workspaceRoot: string;
  }>;
  readonly sharedProjectId: ProjectId | null;
  readonly managedPolicy?: ManagedPolicySummary | undefined;
  readonly canWrite: boolean;
  readonly onClose: () => void;
  readonly onSaved: () => void;
  readonly onSavingChange?: ((saving: boolean) => void) | undefined;
}) {
  const gt = useGT();
  const settings = useEnvironmentSettings(props.environmentId);
  const updateSettings = useUpdateEnvironmentSettings(props.environmentId);
  const getProfileContent = useAtomCommand(botMemoryEnvironment.getProfileContent, {
    reportFailure: false,
  });
  const updateProfileContent = useAtomCommand(botMemoryEnvironment.updateProfileContent, {
    reportFailure: false,
  });
  const [createdBotId, setCreatedBotId] = useState<BotId | null>(null);
  const sessionBotId = props.session.kind === "edit" ? props.session.botId : null;
  const editingBotId = sessionBotId ?? createdBotId;
  const editingBot = editingBotId === null ? undefined : props.bots[editingBotId];
  const canEdit =
    props.canWrite &&
    (editingBotId === null ||
      !isManagedSettingPath(props.managedPolicy, `collaboration.bots.${editingBotId}`));
  const createTemplateCopy =
    props.session.kind === "create" && props.session.template !== null
      ? localizedRoleTemplate(props.session.template, gt)
      : undefined;
  const initialDraft =
    props.session.kind === "edit"
      ? editingBot
        ? draftFromProfile(editingBot)
        : draftFromTemplate(null, props.bots, settings.collaboration.defaultPlanner)
      : draftFromTemplate(
          props.session.template,
          props.bots,
          settings.collaboration.defaultPlanner ??
            settings.collaboration.defaultWorker?.modelSelection ??
            null,
          createTemplateCopy,
        );
  const [draft, setDraft] = useState<BotDraft>(() => ({
    ...initialDraft,
    memoryProjectId: props.sharedProjectId,
  }));
  type MemoryLoadState = "idle" | "loading" | "loaded" | "error";
  const editing = editingBotId !== null;
  const loadedBotId = sessionBotId;
  const [initialMemoryMode] = useState(() => initialDraft.memoryMode);
  const [soulLoadState, setSoulLoadState] = useState<MemoryLoadState>(
    editing ? "loading" : "loaded",
  );
  const [globalLoadState, setGlobalLoadState] = useState<MemoryLoadState>(
    editing ? (initialMemoryMode === "persistent" ? "loading" : "idle") : "loaded",
  );
  const [projectLoadState, setProjectLoadState] = useState<MemoryLoadState>(
    editing ? (initialMemoryMode === "persistent" ? "loading" : "idle") : "loaded",
  );
  const [memoryDirty, setMemoryDirty] = useState(() => ({
    soul: !editing && initialDraft.memory.soul.length > 0,
    globalMemory: false,
    projectMemory: false,
  }));
  const [saving, setSavingState] = useState(false);
  const setSaving = (next: boolean) => {
    setSavingState(next);
    props.onSavingChange?.(next);
  };
  const resetSavingOnUnmount = useEffectEvent(() => {
    props.onSavingChange?.(false);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears parent dialog saving lock if editor unmounts mid-save
  useEffect(() => () => resetSavingOnUnmount(), []);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const formId = useId();
  const profileRequestSeq = useRef(0);
  const projectRequestSeq = useRef(0);
  const projectMemoryCacheRef = useRef(
    new Map<ProjectId, { readonly value: string; readonly dirty: boolean }>(),
  );
  const memoryProjectId =
    draft.memoryProjectId !== null &&
    props.projects.some((project) => project.id === draft.memoryProjectId)
      ? draft.memoryProjectId
      : (props.sharedProjectId ?? props.projects[0]?.id ?? null);

  const requestProfileContent = (botId: BotId, projectId: ProjectId | null) =>
    getProfileContent({
      environmentId: props.environmentId,
      input: {
        botId,
        ...(projectId === null ? {} : { projectId }),
      },
    });
  const loadInitialProfileContent = useEffectEvent((botId: BotId, projectId: ProjectId | null) =>
    requestProfileContent(botId, projectId),
  );

  const [initialMemoryProjectId] = useState(() => memoryProjectId);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads a Bot's saved SOUL and memory when the editor opens
  useEffect(() => {
    if (loadedBotId === null) return;
    let cancelled = false;
    void loadInitialProfileContent(loadedBotId, initialMemoryProjectId).then((result) => {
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
      setDraft((current) => ({
        ...current,
        memory: {
          ...current.memory,
          soul: result.value.soul,
          ...(initialMemoryMode === "persistent"
            ? {
                globalMemory: result.value.globalMemory,
                projectMemory: result.value.projectMemory,
              }
            : {}),
        },
      }));
      setSoulLoadState("loaded");
      if (initialMemoryMode === "persistent") {
        if (initialMemoryProjectId !== null) {
          projectMemoryCacheRef.current.set(initialMemoryProjectId, {
            value: result.value.projectMemory,
            dirty: false,
          });
        }
        setGlobalLoadState("loaded");
        setProjectLoadState("loaded");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [initialMemoryMode, initialMemoryProjectId, loadedBotId, gt]);

  const updateDraft = (change: Partial<BotDraft>) =>
    setDraft((current) => ({ ...current, ...change }));

  const updateSoul = (value: string) => {
    setDraft((current) => ({ ...current, memory: { ...current.memory, soul: value } }));
    setMemoryDirty((current) => (current.soul ? current : { ...current, soul: true }));
  };

  const updateMemory = (scope: MemoryScope, value: string) => {
    setDraft((current) => ({
      ...current,
      memory: {
        ...current.memory,
        [scope === "global" ? "globalMemory" : "projectMemory"]: value,
      },
    }));
    setMemoryDirty((current) => {
      const key = scope === "global" ? "globalMemory" : "projectMemory";
      return current[key] ? current : { ...current, [key]: true };
    });
    if (scope === "project" && memoryProjectId !== null) {
      projectMemoryCacheRef.current.set(memoryProjectId, { value, dirty: true });
    }
  };

  const id = draft.id.trim();
  const idProblem = editing
    ? null
    : id.length === 0
      ? gt`Enter a Bot ID.`
      : !BOT_ID_PATTERN.test(id)
        ? gt`Use lowercase letters, numbers, - and _, starting with a letter or number.`
        : id.length > BOT_ID_MAX_LENGTH
          ? gt`Bot ID must be 48 characters or fewer.`
          : Object.hasOwn(props.bots, id)
            ? gt`A Bot with this ID already exists.`
            : null;
  const nameProblem = draft.name.trim().length === 0 ? gt`Enter a name.` : null;
  const roleProblem = draft.role.trim().length === 0 ? gt`Enter a role.` : null;
  const modelProblem =
    draft.modelBinding === "fixed" && draft.modelSelection === null
      ? gt`Choose a model for a fixed-model Bot.`
      : null;
  const badgeProblem = badgeTextInvalid(draft.badgeText)
    ? gt`Badge text must be 1-2 visible characters.`
    : null;
  const accentProblem = accentColorInvalid(draft.accentColor)
    ? gt`Accent color must be a hex color such as #3b82f6.`
    : null;
  const atBotLimit = !editing && Object.keys(props.bots).length >= MAX_COLLABORATION_BOTS;
  const formProblem =
    idProblem ?? nameProblem ?? roleProblem ?? modelProblem ?? badgeProblem ?? accentProblem;
  const hasAdvancedProblem = idProblem !== null || badgeProblem !== null || accentProblem !== null;
  const showAdvanced = advancedOpen || hasAdvancedProblem;
  const personalMemoryMode = draft.memoryMode === "persistent";
  const memoryLoading =
    soulLoadState === "loading" ||
    (personalMemoryMode && (globalLoadState === "loading" || projectLoadState === "loading"));
  const saveDisabled =
    !canEdit || saving || memoryLoading || uploadBusy || formProblem !== null || atBotLimit;
  const soulDisabled = !canEdit || saving || soulLoadState !== "loaded";
  const personalLocked = draft.memoryMode === "ephemeral" || !canEdit || saving;
  const globalMemoryDisabled = personalLocked || globalLoadState !== "loaded";
  const projectMemoryDisabled =
    personalLocked || projectLoadState !== "loaded" || memoryProjectId === null;

  const avatarConfig = avatarConfigFromDraft(draft);
  const modelSelection = draft.modelSelection;
  const modelEntry = props.entries.find((entry) => entry.instanceId === modelSelection?.instanceId);
  const previewResolution = resolveBotAvatarPreset(avatarConfig, {
    model: modelSelection?.model,
    driver: modelEntry?.driverKind,
  });
  const temperamentPresetId =
    draft.avatarMode === "preset" && draft.avatarPresetId !== undefined
      ? draft.avatarPresetId
      : previewResolution.source === "preset" || previewResolution.source === "model"
        ? previewResolution.presetId
        : null;

  const handleAvatarFile = async (file: File | undefined) => {
    if (!file || uploadBusy || !canEdit) return;
    setUploadBusy(true);
    const result = await rasterizeBotAvatarFile(file).then(
      (dataUrl) => ({ ok: true as const, dataUrl }),
      (uploadError) => ({
        ok: false as const,
        message:
          uploadError instanceof Error
            ? uploadError.message
            : gt`Could not read the selected image.`,
      }),
    );
    setUploadBusy(false);
    if (!result.ok) {
      toastManager.add({
        type: "error",
        title: gt`Could not set custom avatar`,
        description: result.message,
      });
      return;
    }
    updateDraft({
      avatarMode: "custom",
      customAvatarDataUrl: result.dataUrl,
    });
  };

  const loadPersonalMemory = (projectId: ProjectId | null) => {
    if (editingBotId === null) return;
    const botId = editingBotId;
    const requestId = profileRequestSeq.current + 1;
    profileRequestSeq.current = requestId;
    projectRequestSeq.current += 1;
    const preserveGlobal = memoryDirty.globalMemory;
    const preserveProject = memoryDirty.projectMemory;
    setGlobalLoadState("loading");
    setProjectLoadState("loading");
    void requestProfileContent(botId, projectId).then((result) => {
      if (profileRequestSeq.current !== requestId) return;
      if (result._tag !== "Success") {
        setGlobalLoadState("error");
        setProjectLoadState("error");
        setError(gt`Could not load this Bot's SOUL and memory.`);
        return;
      }
      if (!preserveProject && projectId !== null) {
        projectMemoryCacheRef.current.set(projectId, {
          value: result.value.projectMemory,
          dirty: false,
        });
      }
      setError(null);
      setDraft((current) => ({
        ...current,
        memory: {
          ...current.memory,
          globalMemory: preserveGlobal ? current.memory.globalMemory : result.value.globalMemory,
          projectMemory: preserveProject
            ? current.memory.projectMemory
            : result.value.projectMemory,
        },
      }));
      setGlobalLoadState("loaded");
      setProjectLoadState("loaded");
    });
  };

  const handleMemoryModeChange = (mode: BotMemoryMode) => {
    updateDraft({ memoryMode: mode });
    if (mode === "persistent" && editingBotId !== null && !personalMemoryMode) {
      loadPersonalMemory(memoryProjectId);
    }
  };

  const loadMemoryProject = (nextProjectId: ProjectId) => {
    if (memoryProjectId !== null && (projectLoadState === "loaded" || memoryDirty.projectMemory)) {
      projectMemoryCacheRef.current.set(memoryProjectId, {
        value: draft.memory.projectMemory,
        dirty: memoryDirty.projectMemory,
      });
    }
    const cached = projectMemoryCacheRef.current.get(nextProjectId);
    if (cached !== undefined) {
      setDraft((current) => ({
        ...current,
        memoryProjectId: nextProjectId,
        memory: { ...current.memory, projectMemory: cached.value },
      }));
      setMemoryDirty((current) => ({ ...current, projectMemory: cached.dirty }));
      setProjectLoadState("loaded");
      return;
    }
    if (editingBotId === null || !personalMemoryMode) {
      projectMemoryCacheRef.current.set(nextProjectId, { value: "", dirty: false });
      setDraft((current) => ({
        ...current,
        memoryProjectId: nextProjectId,
        memory: { ...current.memory, projectMemory: "" },
      }));
      setMemoryDirty((current) => ({ ...current, projectMemory: false }));
      setProjectLoadState("loaded");
      return;
    }
    const botId = editingBotId;
    const requestId = projectRequestSeq.current + 1;
    projectRequestSeq.current = requestId;
    setDraft((current) => ({
      ...current,
      memoryProjectId: nextProjectId,
      memory: { ...current.memory, projectMemory: "" },
    }));
    setMemoryDirty((current) => ({ ...current, projectMemory: false }));
    setProjectLoadState("loading");
    void requestProfileContent(botId, nextProjectId).then((result) => {
      if (projectRequestSeq.current !== requestId) return;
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
      setDraft((current) =>
        current.memoryProjectId === nextProjectId
          ? {
              ...current,
              memory: { ...current.memory, projectMemory: result.value.projectMemory },
            }
          : current,
      );
      setProjectLoadState("loaded");
      setMemoryDirty((current) =>
        current.projectMemory ? current : { ...current, projectMemory: false },
      );
    });
  };

  const save = async () => {
    if (saveDisabled) return;
    const botId = id as BotId;
    const wasCreating = props.session.kind === "create";
    const profile = profileFromDraft(draft, editingBot, new Date().toISOString());
    const baseMemory: {
      botId: BotId;
      soul?: string;
      globalMemory?: string;
      projectId?: ProjectId;
      projectMemory?: string;
    } = { botId };
    if (memoryDirty.soul && soulLoadState === "loaded") {
      baseMemory.soul = draft.memory.soul;
    }
    if (
      draft.memoryMode === "persistent" &&
      memoryDirty.globalMemory &&
      globalLoadState === "loaded"
    ) {
      baseMemory.globalMemory = draft.memory.globalMemory;
    }
    const dirtyProjects = new Map<ProjectId, string>();
    if (
      draft.memoryMode === "persistent" &&
      memoryDirty.projectMemory &&
      projectLoadState === "loaded" &&
      memoryProjectId !== null
    ) {
      projectMemoryCacheRef.current.set(memoryProjectId, {
        value: draft.memory.projectMemory,
        dirty: true,
      });
    }
    if (draft.memoryMode === "persistent") {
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
        memoryWrites.push({ botId, projectId, projectMemory });
      }
    }
    setSaving(true);
    const persistMemory = async () => {
      if (memoryWrites.length === 0) {
        setSaving(false);
        props.onSaved();
        return;
      }
      for (const write of memoryWrites) {
        const result = await updateProfileContent({
          environmentId: props.environmentId,
          input: write,
        });
        if (result._tag !== "Success") {
          setSaving(false);
          setError(gt`Bot saved, but SOUL and memory were not`);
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
      props.onSaved();
    };
    updateSettings(
      { collaboration: { bots: { [profile.id]: profile } } },
      {
        onSaved: () => {
          if (wasCreating) setCreatedBotId(botId);
          void persistMemory();
        },
        onFailed: () => setSaving(false),
      },
    );
  };

  const renderModelPicker = () => {
    const target = modelSelection ?? NO_PROVIDER_MODEL_SELECTION;
    const options = new Map(
      props.entries.map((entry) => [
        entry.instanceId,
        getAppModelOptionsForInstance(
          settings,
          entry,
          entry.instanceId === target.instanceId ? target.model : null,
        ),
      ]),
    );
    const selectedEntry = props.entries.find(
      (entry) => entry.instanceId === modelSelection?.instanceId,
    );
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        <ProviderModelPicker
          environmentId={props.environmentId}
          activeInstanceId={target.instanceId}
          model={target.model}
          lockedProvider={null}
          instanceEntries={props.entries}
          modelOptionsByInstance={options}
          triggerAriaLabel={gt`Bot model`}
          {...(modelSelection ? {} : { triggerLabel: gt`Choose model` })}
          disabled={!canEdit}
          triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
          onInstanceModelChange={(instanceId, model) =>
            updateDraft({
              modelSelection: pickModelSelection(target, instanceId, model),
            })
          }
        />
        {modelSelection && selectedEntry ? (
          <TraitsPicker
            provider={selectedEntry.driverKind}
            instanceId={selectedEntry.instanceId}
            models={selectedEntry.models}
            model={modelSelection.model}
            modelOptions={modelSelection.options}
            allowPromptInjectedEffort={false}
            disabled={!canEdit}
            triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
            onModelOptionsChange={(options) =>
              updateDraft({
                modelSelection: createModelSelection(
                  modelSelection.instanceId,
                  modelSelection.model,
                  options,
                ),
              })
            }
          />
        ) : null}
      </div>
    );
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{editing ? <T>Edit Bot</T> : <T>New Bot</T>}</DialogTitle>
        <DialogDescription>
          <T>
            Bots act as AI teammates. Their SOUL, avatar, and model travel with every thread they
            join.
          </T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <form
          id={formId}
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div className="flex flex-wrap items-center gap-3">
            <BotAvatar
              environmentId={props.environmentId}
              avatar={avatarConfig}
              model={modelSelection?.model}
              driverKind={modelEntry?.driverKind}
              provider={modelEntry ? botAvatarProviderFromEntry(modelEntry) : null}
              size="lg"
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{draft.name.trim() || gt`New Bot`}</p>
              <p className="truncate text-xs text-muted-foreground">
                {draft.role.trim() || gt`Role`}
              </p>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor={`${formId}-name`}>
                <T>Name</T>
              </Label>
              <Input
                id={`${formId}-name`}
                aria-label={gt`Bot name`}
                value={draft.name}
                maxLength={32}
                disabled={!canEdit}
                onChange={(event) => {
                  const name = event.target.value;
                  setDraft((current) => ({
                    ...current,
                    name,
                    id:
                      current.idTouched || editing
                        ? current.id
                        : name.trim().length > 0
                          ? uniqueBotId(name, props.bots)
                          : "bot",
                  }));
                }}
              />
              {nameProblem ? (
                <p className="text-xs text-destructive-foreground">{nameProblem}</p>
              ) : null}
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={`${formId}-role`}>
                <T>Role</T>
              </Label>
              <Input
                id={`${formId}-role`}
                aria-label={gt`Bot role`}
                value={draft.role}
                maxLength={48}
                disabled={!canEdit}
                onChange={(event) => updateDraft({ role: event.target.value })}
              />
              {roleProblem ? (
                <p className="text-xs text-destructive-foreground">{roleProblem}</p>
              ) : null}
            </div>
          </div>

          <div className="grid gap-2">
            <div className="grid gap-1.5 sm:max-w-xs">
              <Label>
                <T>Model binding</T>
              </Label>
              <Select
                value={draft.modelBinding}
                disabled={!canEdit}
                onValueChange={(value) => {
                  if (value === null) return;
                  const binding = value as BotModelBinding;
                  updateDraft({
                    modelBinding: binding,
                    ...(binding === "fixed" && draft.modelSelection === null
                      ? {
                          modelSelection:
                            settings.collaboration.defaultPlanner ??
                            settings.collaboration.defaultWorker?.modelSelection ??
                            null,
                        }
                      : {}),
                  });
                }}
              >
                <SelectTrigger aria-label={gt`Bot model binding`}>
                  <SelectValue>
                    {(value: BotModelBinding | null) =>
                      value === "fixed" ? <T>Fixed model</T> : <T>Auto dispatch</T>
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="start" alignItemWithTrigger={false}>
                  <SelectItem value="fixed">
                    <T>Fixed model</T>
                  </SelectItem>
                  <SelectItem value="auto">
                    <T>Auto dispatch</T>
                  </SelectItem>
                </SelectPopup>
              </Select>
            </div>
            {draft.modelBinding === "fixed" ? (
              <div className="grid gap-1.5">
                <Label>
                  <T>Model</T>
                </Label>
                {renderModelPicker()}
                {modelProblem ? (
                  <p className="text-xs text-destructive-foreground">{modelProblem}</p>
                ) : null}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                <T>
                  Auto dispatch chooses a model and reasoning effort for each task. Other Bots can
                  share the same model.
                </T>
              </p>
            )}
          </div>

          <div className="grid gap-3 rounded-lg border border-border/70 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label>
                <T>Avatar</T>
              </Label>
              <Select
                value={draft.avatarMode}
                disabled={!canEdit}
                onValueChange={(value) => {
                  if (value === null) return;
                  const mode = value as BotAvatarMode;
                  updateDraft({
                    avatarMode: mode,
                    ...(mode === "preset" && draft.avatarPresetId === undefined
                      ? { avatarPresetId: "claude" as BotAvatarPresetId }
                      : {}),
                  });
                }}
              >
                <SelectTrigger aria-label={gt`Avatar source`} className="w-auto min-w-36">
                  <SelectValue>
                    {(value: BotAvatarMode | null) =>
                      value === null ? gt`Avatar source` : renderAvatarModeLabel(value)
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  {(["model", "preset", "custom"] as const).map((mode) => (
                    <SelectItem key={mode} value={mode}>
                      {renderAvatarModeLabel(mode)}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            {draft.avatarMode === "model" ? (
              <p className="text-xs text-muted-foreground">
                <T>The avatar follows this Bot&apos;s model family or provider.</T>
              </p>
            ) : null}
            {draft.avatarMode === "preset" ? (
              <div className="flex flex-wrap gap-2">
                {BOT_AVATAR_PRESET_IDS.map((presetId) => {
                  const selected = draft.avatarPresetId === presetId;
                  return (
                    <button
                      key={presetId}
                      type="button"
                      aria-label={`${gt`Avatar preset`} ${presetId}`}
                      aria-pressed={selected}
                      disabled={!canEdit}
                      className={
                        selected
                          ? "rounded-full ring-2 ring-primary ring-offset-2 ring-offset-background"
                          : "rounded-full opacity-75 hover:opacity-100"
                      }
                      onClick={() => updateDraft({ avatarPresetId: presetId })}
                    >
                      <img
                        src={BOT_AVATAR_PRESET_URLS[presetId]}
                        alt=""
                        aria-hidden="true"
                        className="size-9 rounded-full object-cover"
                      />
                    </button>
                  );
                })}
              </div>
            ) : null}
            {draft.avatarMode === "custom" ? (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  aria-label={gt`Upload custom avatar`}
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  disabled={!canEdit || uploadBusy}
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = "";
                    void handleAvatarFile(file);
                  }}
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!canEdit || uploadBusy}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <UploadIcon />
                  {uploadBusy ? <T>Processing…</T> : <T>Upload image</T>}
                </Button>
                {draft.customAvatarDataUrl ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!canEdit || uploadBusy}
                    onClick={() => updateDraft({ customAvatarDataUrl: undefined })}
                  >
                    <XIcon />
                    <T>Remove custom avatar</T>
                  </Button>
                ) : null}
                <span className="text-xs text-muted-foreground">
                  <T>Square crop, compressed to 48 KB as WebP or PNG.</T>
                </span>
              </div>
            ) : null}
          </div>

          <div className="grid gap-3 rounded-lg border border-border/70 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label htmlFor={`${formId}-soul`}>
                <T>SOUL</T>
              </Label>
              <div className="flex items-center gap-2">
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={soulDisabled || temperamentPresetId === null}
                  onClick={() => {
                    if (temperamentPresetId === null) return;
                    const hint = BOT_MODEL_TEMPERAMENT_HINTS[temperamentPresetId];
                    updateSoul(hint.soulHint.slice(0, BOT_SOUL_MAX_CHARS));
                  }}
                >
                  <T>Fill model temperament draft</T>
                </Button>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {draft.memory.soul.length}/{BOT_SOUL_MAX_CHARS}
                </span>
              </div>
            </div>
            <Textarea
              id={`${formId}-soul`}
              aria-label={gt`Bot SOUL`}
              value={draft.memory.soul}
              maxLength={BOT_SOUL_MAX_CHARS}
              rows={4}
              disabled={soulDisabled}
              placeholder={gt`How this Bot thinks, communicates, and approaches work…`}
              onChange={(event) => updateSoul(event.target.value)}
            />
          </div>

          <div className="grid gap-3">
            <CollapsibleSectionHeader
              expanded={showAdvanced}
              onClick={() => {
                if (hasAdvancedProblem) {
                  setAdvancedOpen(true);
                  return;
                }
                setAdvancedOpen((open) => !open);
              }}
            >
              <T>Advanced</T>
            </CollapsibleSectionHeader>
            {showAdvanced ? (
              <div className="grid gap-4 rounded-lg border border-border/60 p-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="grid gap-1.5">
                    <Label htmlFor={`${formId}-id`}>
                      <T>Bot ID</T>
                    </Label>
                    <Input
                      id={`${formId}-id`}
                      aria-label={gt`Bot ID`}
                      value={draft.id}
                      maxLength={BOT_ID_MAX_LENGTH}
                      readOnly={editing}
                      disabled={editing || !canEdit}
                      onChange={(event) => {
                        if (editing) return;
                        updateDraft({ id: event.target.value, idTouched: true });
                      }}
                    />
                    {idProblem ? (
                      <p className="text-xs text-destructive-foreground">{idProblem}</p>
                    ) : null}
                  </div>
                  <div className="grid gap-1.5">
                    <Label>
                      <T>Role kind</T>
                    </Label>
                    <Select
                      value={draft.roleKind}
                      disabled={!canEdit}
                      onValueChange={(value) => {
                        if (value !== null) updateDraft({ roleKind: value as BotRoleKind });
                      }}
                    >
                      <SelectTrigger aria-label={gt`Bot role kind`}>
                        <SelectValue>
                          {(value: BotRoleKind | null) =>
                            value === null ? gt`Choose role kind` : renderRoleKindLabel(value)
                          }
                        </SelectValue>
                      </SelectTrigger>
                      <SelectPopup align="start" alignItemWithTrigger={false}>
                        {(["lead", "worker", "both"] as const).map((kind) => (
                          <SelectItem key={kind} value={kind}>
                            {renderRoleKindLabel(kind)}
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor={`${formId}-badge`}>
                      <T>Badge text</T>
                    </Label>
                    <Input
                      id={`${formId}-badge`}
                      aria-label={gt`Badge text`}
                      value={draft.badgeText}
                      maxLength={16}
                      placeholder={gt`Optional, 1-2 characters`}
                      disabled={!canEdit}
                      onChange={(event) => updateDraft({ badgeText: event.target.value })}
                    />
                    {badgeProblem ? (
                      <p className="text-xs text-destructive-foreground">{badgeProblem}</p>
                    ) : null}
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor={`${formId}-accent`}>
                      <T>Accent color</T>
                    </Label>
                    <Input
                      id={`${formId}-accent`}
                      aria-label={gt`Accent color`}
                      value={draft.accentColor}
                      maxLength={7}
                      placeholder="#3b82f6"
                      disabled={!canEdit}
                      onChange={(event) => updateDraft({ accentColor: event.target.value })}
                    />
                    {accentProblem ? (
                      <p className="text-xs text-destructive-foreground">{accentProblem}</p>
                    ) : null}
                  </div>
                </div>

                <div className="grid gap-3 rounded-lg border border-border/60 p-3">
                  <div className="grid gap-1.5 sm:max-w-xs">
                    <Label>
                      <T>Long-term memory</T>
                    </Label>
                    <Select
                      value={draft.memoryMode}
                      disabled={!canEdit}
                      onValueChange={(value) => {
                        if (value !== null) handleMemoryModeChange(value as BotMemoryMode);
                      }}
                    >
                      <SelectTrigger aria-label={gt`Bot memory mode`}>
                        <SelectValue>
                          {(value: BotMemoryMode | null) =>
                            value === "ephemeral" ? <T>Ephemeral</T> : <T>Persistent</T>
                          }
                        </SelectValue>
                      </SelectTrigger>
                      <SelectPopup align="start" alignItemWithTrigger={false}>
                        {(["persistent", "ephemeral"] as const).map((mode) => (
                          <SelectItem key={mode} value={mode}>
                            {renderMemoryModeLabel(mode)}
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  </div>
                  {draft.memoryMode === "ephemeral" ? (
                    <p className="text-xs text-muted-foreground">
                      <T>
                        Ephemeral Bots start fresh every thread and do not keep personal memory.
                        Their SOUL still guides each thread.
                      </T>
                    </p>
                  ) : null}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label>
                      <T>Personal memory</T>
                    </Label>
                    <div className="flex items-center gap-1.5">
                      {(["global", "project"] as const).map((scope) => (
                        <Button
                          key={scope}
                          size="micro"
                          variant={draft.memoryScope === scope ? "secondary" : "outline"}
                          aria-pressed={draft.memoryScope === scope}
                          disabled={personalLocked}
                          onClick={() => updateDraft({ memoryScope: scope })}
                        >
                          {scope === "global" ? <T>Global</T> : <T>Project</T>}
                        </Button>
                      ))}
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={
                          draft.memoryScope === "global"
                            ? globalMemoryDisabled
                            : projectMemoryDisabled
                        }
                        onClick={() => updateMemory(draft.memoryScope, "")}
                      >
                        <T>Clear</T>
                      </Button>
                    </div>
                  </div>
                  {draft.memoryScope === "project" ? (
                    <Select
                      value={memoryProjectId}
                      disabled={
                        personalLocked ||
                        globalLoadState === "loading" ||
                        projectLoadState === "loading" ||
                        props.projects.length === 0
                      }
                      onValueChange={(value) => {
                        if (value !== null) loadMemoryProject(value);
                      }}
                    >
                      <SelectTrigger
                        size="sm"
                        aria-label={gt`Personal memory project`}
                        className="w-full sm:w-64"
                      >
                        <SelectValue>
                          {(value: ProjectId | null) => {
                            const project = props.projects.find((entry) => entry.id === value);
                            return project ? projectLabel(project) : gt`Select a project`;
                          }}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectPopup align="start" alignItemWithTrigger={false}>
                        {props.projects.map((project) => (
                          <SelectItem key={project.id} value={project.id}>
                            {projectLabel(project)}
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  ) : null}
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-xs text-muted-foreground">
                      {draft.memoryScope === "global" ? (
                        <T>Global personal memory</T>
                      ) : (
                        <T>Project personal memory</T>
                      )}
                    </span>
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {draft.memoryScope === "global"
                        ? draft.memory.globalMemory.length
                        : draft.memory.projectMemory.length}
                      /{BOT_MEMORY_MAX_CHARS}
                    </span>
                  </div>
                  <Textarea
                    aria-label={
                      draft.memoryScope === "global"
                        ? gt`Global personal memory`
                        : gt`Project personal memory`
                    }
                    value={
                      draft.memoryScope === "global"
                        ? draft.memory.globalMemory
                        : draft.memory.projectMemory
                    }
                    maxLength={BOT_MEMORY_MAX_CHARS}
                    rows={3}
                    disabled={
                      draft.memoryScope === "global" ? globalMemoryDisabled : projectMemoryDisabled
                    }
                    placeholder={gt`What this Bot should remember across threads…`}
                    onChange={(event) => updateMemory(draft.memoryScope, event.target.value)}
                  />
                  {draft.memoryMode === "ephemeral" ? (
                    <p className="text-xs text-muted-foreground">
                      <T>
                        Ephemeral Bots cannot store personal memory. Their SOUL still applies to
                        every thread.
                      </T>
                    </p>
                  ) : null}
                </div>

                <TagListEditor
                  label={gt`Specialties`}
                  tags={draft.specialties}
                  inputValue={draft.specialtyInput}
                  max={6}
                  maxLength={48}
                  placeholder={gt`e.g. architecture`}
                  disabled={!canEdit}
                  inputLabel={gt`New specialty`}
                  addLabel={gt`Add specialty`}
                  onInputChange={(value) => updateDraft({ specialtyInput: value })}
                  onAdd={(value) =>
                    setDraft((current) =>
                      current.specialties.length >= 6 || current.specialties.includes(value)
                        ? current
                        : {
                            ...current,
                            specialties: [...current.specialties, value],
                            specialtyInput: "",
                          },
                    )
                  }
                  onRemove={(tag) =>
                    setDraft((current) => ({
                      ...current,
                      specialties: current.specialties.filter((entry) => entry !== tag),
                    }))
                  }
                />
                <TagListEditor
                  label={gt`Mounted skills`}
                  tags={draft.mountedSkills}
                  inputValue={draft.skillInput}
                  max={8}
                  maxLength={64}
                  placeholder={gt`Skill name`}
                  disabled={!canEdit}
                  inputLabel={gt`New mounted skill`}
                  addLabel={gt`Add skill`}
                  onInputChange={(value) => updateDraft({ skillInput: value })}
                  onAdd={(value) =>
                    setDraft((current) =>
                      current.mountedSkills.length >= 8 || current.mountedSkills.includes(value)
                        ? current
                        : {
                            ...current,
                            mountedSkills: [...current.mountedSkills, value],
                            skillInput: "",
                          },
                    )
                  }
                  onRemove={(tag) =>
                    setDraft((current) => ({
                      ...current,
                      mountedSkills: current.mountedSkills.filter((entry) => entry !== tag),
                    }))
                  }
                />
              </div>
            ) : null}
          </div>
          {!canEdit ? (
            <p className="text-xs text-muted-foreground">
              <T>You do not have permission to edit this Bot.</T>
            </p>
          ) : null}
          {error ? (
            <p className="text-xs text-destructive-foreground" role="alert">
              {error}
            </p>
          ) : null}
          {formProblem && !error ? (
            <p className="text-xs text-muted-foreground">{formProblem}</p>
          ) : null}
        </form>
      </DialogPanel>
      <DialogFooter variant="bare">
        <Button variant="outline" disabled={saving} onClick={props.onClose}>
          <T>Cancel</T>
        </Button>
        <Button type="submit" form={formId} disabled={saveDisabled}>
          {saving ? <T>Saving…</T> : <T>Save Bot</T>}
        </Button>
      </DialogFooter>
    </>
  );
}

export function CollaborationBotsSection(props: {
  readonly environmentId: EnvironmentId;
  readonly bots: CollaborationBots;
  readonly botChatAvatarSize: BotChatAvatarSize;
  readonly entries: ReadonlyArray<ProviderInstanceEntry>;
  readonly canWrite: boolean;
  readonly managedPolicy?: ManagedPolicySummary | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const setting = useSearchableSetting();
  const projects = useProjects().filter(
    (project) => project.environmentId === props.environmentId && project.archivedAt == null,
  );
  const updateSettings = useUpdateEnvironmentSettings(props.environmentId);
  const [session, setSession] = useState<EditorSession | null>(null);
  const [editorSaving, setEditorSaving] = useState(false);
  const [deleteTargetId, setDeleteTargetId] = useState<BotId | null>(null);
  const [sharedProjectId, setSharedProjectId] = useState<ProjectId | null>(null);
  const botsManagedLocked = isManagedSettingPath(props.managedPolicy, "collaboration.bots");
  const chatAvatarSizeManagedLocked = isManagedSettingPath(
    props.managedPolicy,
    "collaboration.botChatAvatarSize",
  );
  const canWriteChatAvatarSize = props.canWrite && !chatAvatarSizeManagedLocked;
  const canWriteSection = props.canWrite && !botsManagedLocked;
  const canWriteBot = (botId: BotId) =>
    canWriteSection && !isManagedSettingPath(props.managedPolicy, `collaboration.bots.${botId}`);
  const bots = Object.values(props.bots).toSorted((left, right) =>
    left.name.localeCompare(right.name),
  );
  const badges = resolveBotProfileBadges(bots, props.entries);
  const deleteTarget = deleteTargetId === null ? undefined : props.bots[deleteTargetId];
  const effectiveSharedProjectId =
    sharedProjectId !== null && projects.some((project) => project.id === sharedProjectId)
      ? sharedProjectId
      : (projects[0]?.id ?? null);
  const canCreate = canWriteSection && bots.length < MAX_COLLABORATION_BOTS;
  const chatAvatarSizeLabels: Record<BotChatAvatarSize, string> = {
    sm: gt`Small`,
    md: gt`Medium`,
    lg: gt`Large`,
    xl: gt`Extra large`,
  };
  const previewBot = bots.find((bot) => bot.enabled);
  const previewEntry = previewBot
    ? props.entries.find((entry) => entry.instanceId === previewBot.modelSelection?.instanceId)
    : undefined;

  const patchBot = (bot: CollaborationBotProfile, change: Partial<CollaborationBotProfile>) => {
    if (!canWriteBot(bot.id)) return;
    const next: CollaborationBotProfile = {
      ...bot,
      ...change,
      updatedAt: new Date().toISOString(),
    };
    updateSettings({ collaboration: { bots: { [bot.id]: next } } });
  };

  return (
    <>
      <ProjectSharedMemorySection
        environmentId={props.environmentId}
        canWrite={props.canWrite}
        selectedProjectId={sharedProjectId}
        onSelectProject={setSharedProjectId}
      />
      <SettingsSection
        id={setting("collaboration-bots").id}
        title={setting("collaboration-bots").title}
        description={
          botsManagedLocked && props.managedPolicy?.organization ? (
            <>
              <T>
                Define AI teammates with their own role, model, avatar, SOUL, and memory. Bots can
                share the same model.
              </T>{" "}
              {gt`Managed by ${{ organization: props.managedPolicy.organization }}.`}
            </>
          ) : (
            <T>
              Define AI teammates with their own role, model, avatar, SOUL, and memory. Bots can
              share the same model.
            </T>
          )
        }
        headerAction={
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            <Button
              size="xs"
              variant="outline"
              disabled={!canCreate}
              onClick={() => setSession({ kind: "create", template: null })}
            >
              <PlusIcon />
              <T>New Bot</T>
            </Button>
            <Menu>
              <MenuTrigger render={<Button size="xs" variant="outline" disabled={!canCreate} />}>
                <BotIcon />
                <T>Create from template</T>
              </MenuTrigger>
              <MenuPopup align="end">
                {BOT_ROLE_TEMPLATES.map((template) => {
                  const localized = localizedRoleTemplate(template, gt);
                  return (
                    <MenuItem
                      key={template.id}
                      onClick={() => setSession({ kind: "create", template })}
                    >
                      <div className="flex flex-col">
                        <span>{localized.name}</span>
                        <span className="text-xs text-muted-foreground">{localized.role}</span>
                      </div>
                    </MenuItem>
                  );
                })}
              </MenuPopup>
            </Menu>
          </div>
        }
      >
        <SettingsRow
          {...setting("collaboration-bot-chat-avatar-size")}
          serverScoped
          managedPaths={["collaboration.botChatAvatarSize"]}
          description={<T>How large Bot avatars appear next to replies in chat timelines.</T>}
          control={
            <div className="flex flex-wrap items-center justify-end gap-2">
              <BotAvatar
                environmentId={props.environmentId}
                {...(previewBot
                  ? {
                      avatar: previewBot.avatar,
                      model: botAvatarModel(previewBot, null),
                      badgeText: badges.get(previewBot.id) ?? undefined,
                      driverKind: previewEntry?.driverKind,
                      provider: previewEntry ? botAvatarProviderFromEntry(previewEntry) : null,
                    }
                  : { presetId: "claude" as const })}
                size={botAvatarSizeForChat(props.botChatAvatarSize)}
              />
              <Select
                value={props.botChatAvatarSize}
                disabled={!canWriteChatAvatarSize}
                onValueChange={(value) => {
                  if (value !== null) {
                    updateSettings({
                      collaboration: { botChatAvatarSize: value as BotChatAvatarSize },
                    });
                  }
                }}
              >
                <SelectTrigger size="sm" aria-label={gt`Chat avatar size`}>
                  <SelectValue>
                    {(value: BotChatAvatarSize | null) =>
                      value === null ? gt`Chat avatar size` : chatAvatarSizeLabels[value]
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  {(["sm", "md", "lg", "xl"] as const).map((size) => (
                    <SelectItem key={size} value={size}>
                      {chatAvatarSizeLabels[size]}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          }
        />
        {bots.length === 0 ? (
          <p className="px-4 py-5 text-center text-xs text-muted-foreground">
            <T>No Bots yet. Create one or start from a role template.</T>
          </p>
        ) : (
          <div className="grid gap-2 p-2">
            {bots.map((bot) => {
              const entry = props.entries.find(
                (candidate) => candidate.instanceId === bot.modelSelection?.instanceId,
              );
              const model = botAvatarModel(bot, null);
              const boundLabel =
                bot.modelBinding === "fixed"
                  ? (entry?.models.find((candidate) => candidate.slug === model)?.name ??
                    model ??
                    gt`Fixed model`)
                  : gt`Auto dispatch`;
              const writable = canWriteBot(bot.id);
              return (
                <div
                  key={bot.id}
                  data-bot-card={bot.id}
                  className="flex flex-wrap items-center gap-3 rounded-xl border border-border/70 bg-card/40 px-3 py-2.5"
                >
                  <BotAvatar
                    environmentId={props.environmentId}
                    avatar={bot.avatar}
                    badgeText={badges.get(bot.id) ?? undefined}
                    model={model}
                    driverKind={entry?.driverKind}
                    provider={entry ? botAvatarProviderFromEntry(entry) : null}
                    size="md"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-sm font-medium text-foreground">
                        {bot.name}
                      </span>
                      <Badge variant="outline" size="sm">
                        {bot.memoryMode === "persistent" ? <T>Persistent</T> : <T>Ephemeral</T>}
                      </Badge>
                      <Badge
                        variant={bot.modelBinding === "fixed" ? "info" : "secondary"}
                        size="sm"
                      >
                        {boundLabel}
                      </Badge>
                      {!bot.enabled ? (
                        <Badge variant="outline" size="sm">
                          <T>Disabled</T>
                        </Badge>
                      ) : null}
                    </div>
                    <p className="truncate text-xs text-muted-foreground">
                      {bot.role} · {renderRoleKindLabel(bot.roleKind)}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="icon-micro"
                      variant="ghost"
                      disabled={!writable}
                      aria-label={
                        bot.favorited
                          ? gt`Unfavorite ${{ name: bot.name }}`
                          : gt`Favorite ${{ name: bot.name }}`
                      }
                      aria-pressed={bot.favorited}
                      onClick={() => patchBot(bot, { favorited: !bot.favorited })}
                    >
                      <StarIcon
                        className={
                          bot.favorited ? "fill-current text-warning-foreground" : undefined
                        }
                      />
                    </Button>
                    <Switch
                      size="sm"
                      checked={bot.enabled}
                      disabled={!writable}
                      aria-label={gt`Enable ${{ name: bot.name }}`}
                      onCheckedChange={(checked) => patchBot(bot, { enabled: Boolean(checked) })}
                    />
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={!writable}
                      aria-label={gt`Edit ${{ name: bot.name }}`}
                      onClick={() => setSession({ kind: "edit", botId: bot.id })}
                    >
                      <PencilIcon />
                      <T>Edit</T>
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={!writable}
                      aria-label={gt`Delete ${{ name: bot.name }}`}
                      onClick={() => setDeleteTargetId(bot.id)}
                    >
                      <Trash2Icon />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </SettingsSection>
      <Dialog
        open={session !== null}
        onOpenChange={(open) => {
          if (!open && !editorSaving) setSession(null);
        }}
      >
        <DialogPopup className="max-w-3xl">
          {session === null ? null : (
            <BotEditorDialog
              key={`${props.environmentId}:${
                session.kind === "edit"
                  ? `edit:${session.botId}`
                  : `create:${session.template?.id ?? "blank"}`
              }`}
              environmentId={props.environmentId}
              session={session}
              bots={props.bots}
              entries={props.entries}
              projects={projects}
              sharedProjectId={effectiveSharedProjectId}
              managedPolicy={props.managedPolicy}
              canWrite={session.kind === "edit" ? canWriteBot(session.botId) : canWriteSection}
              onSavingChange={setEditorSaving}
              onClose={() => {
                if (!editorSaving) setSession(null);
              }}
              onSaved={() => {
                setEditorSaving(false);
                setSession(null);
              }}
            />
          )}
        </DialogPopup>
      </Dialog>
      <AlertDialog
        open={deleteTarget !== undefined}
        onOpenChange={(open) => {
          if (!open) setDeleteTargetId(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>Delete this Bot?</T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget
                ? m(
                    msg`Deleting ${{ name: deleteTarget.name }} removes their personal assets: profile, avatar, SOUL, and personal memory. Project shared memory stays, and historical threads keep snapshots of this Bot.`,
                  )
                : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setDeleteTargetId(null)}>
              <T>Cancel</T>
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (deleteTarget && canWriteBot(deleteTarget.id)) {
                  updateSettings({
                    collaboration: { bots: { [deleteTarget.id]: null } },
                  });
                }
                setDeleteTargetId(null);
              }}
            >
              <T>Delete Bot</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
