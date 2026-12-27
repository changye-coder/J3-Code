import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  dedupeProviderSkillsByName,
  isProviderSkillUserInvocable,
  type ProviderSkillSourceKind,
} from "@t3tools/client-runtime/providerSkills";
import {
  getProviderProjectSkillSupport,
  getSkillSourceCopy,
  MAX_IMPORT_SKILL_BYTES,
  parseImportedSkillMarkdown,
  resolveProviderSkillPresentation,
  sanitizeSkillSlug,
  type ProviderSkillPresentation,
} from "@t3tools/client-runtime/skill-presentation";
import {
  composerSkillTargetKey,
  normalizeSkillLocaleKey,
  type ComposerSkillTargetIdentity,
} from "@t3tools/client-runtime/state/composer-skills";
import {
  executeAtomQuery,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthFilesystemReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProjectCreateSkillError, ProjectDeleteSkillError, WORKSPACE_SKILL_SLUG_PATTERN, type ProjectSkillFailureReason, type WorkspaceSkillRoot } from "@t3tools/contracts/project";
import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProviderSkill } from "@t3tools/contracts/server";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import { msg, T, useGT, useLocale, useMessages, Var } from "gt-react";
import {
  EyeIcon,
  EyeOffIcon,
  FileCode2Icon,
  FolderOpenIcon,
  InfoIcon,
  PencilIcon,
  PlusIcon,
  RotateCcwIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import {
  useComposerSkillsStore,
  useCreatedWorkspaceSkills,
  useHiddenSkillKeys,
  useSkillLocalizedOverrides,
} from "~/composerSkillsStore";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { projectEnvironment } from "~/state/projects";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { RefreshIcon } from "../ui/refresh-icon";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";

export type SkillManagerTab = "list" | "create" | "import";
type SkillFilterKind = "all" | "visible" | "hidden" | ProviderSkillSourceKind;

interface SkillManagerRow {
  readonly skill: ServerProviderSkill;
  readonly target: ComposerSkillTargetIdentity;
  readonly targetKey: string;
  readonly presentation: ProviderSkillPresentation;
  readonly invocable: boolean;
  readonly hidden: boolean;
  readonly isCreatedHere: boolean;
}

const SOURCE_LEGEND_KINDS: ReadonlyArray<ProviderSkillSourceKind> = [
  "repo",
  "project",
  "app",
  "personal",
  "system",
  "other",
];

const isProjectCreateSkillError = Schema.is(ProjectCreateSkillError);
const isProjectDeleteSkillError = Schema.is(ProjectDeleteSkillError);

const UNSUPPORTED_RPC_PATTERN =
  /unknown.*(?:rpc|method|tag)|method not found|not implemented|no handler|rpc.*not found|RpcClientError/i;

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

function unwrapFailureError(result: { readonly cause: Cause.Cause<unknown> }): unknown {
  if (!Cause.hasFails(result.cause) && !Cause.hasDies(result.cause)) {
    return null;
  }
  return squashAtomCommandFailure(result);
}

function skillFailureReasonMessage(
  reason: ProjectSkillFailureReason,
  resolve: ReturnType<typeof useMessages>,
  detail: string | null,
  fallback: string,
): string {
  switch (reason) {
    case "conflict":
      return resolve(
        msg(
          "A skill with that ID already exists in this folder. Choose a different ID so existing files are never overwritten.",
        ),
      );
    case "invalid-slug":
      return resolve(
        msg("Invalid skill ID. Use lowercase letters, numbers, hyphens, or underscores."),
      );
    case "not-found":
      return resolve(msg("That skill folder no longer exists on disk."));
    case "not-empty":
      return resolve(
        msg(
          "Cannot delete this skill because its folder contains additional files. Use Hide instead.",
        ),
      );
    case "unmanaged":
      return resolve(
        msg(
          "Cannot delete this skill because the server cannot verify it was created here. Use Hide instead.",
        ),
      );
    case "modified":
      return resolve(
        msg(
          "Cannot delete this skill because SKILL.md was modified externally since creation. Use Hide instead.",
        ),
      );
    case "outside-root":
      return resolve(msg("The target path is outside this workspace's allowed skill directories."));
    case "symlink":
      return resolve(
        msg("Cannot operate on symbolic links or directory junctions inside skill folders."),
      );
    case "unknown-workspace":
      return resolve(msg("Workspace root could not be resolved on the server."));
    case "io":
      return detail || fallback;
  }
}

function formatSkillCommandError(
  result: { readonly cause: Cause.Cause<unknown> },
  resolve: ReturnType<typeof useMessages>,
  fallback: string,
  unsupportedRpcMessage?: string,
): {
  readonly message: string;
  readonly deleteReason: ProjectSkillFailureReason | null;
} {
  const error = unwrapFailureError(result);
  if (error === null) {
    return { message: fallback, deleteReason: null };
  }
  if (isProjectCreateSkillError(error)) {
    return {
      message: skillFailureReasonMessage(
        error.reason,
        resolve,
        error.message.trim() || null,
        fallback,
      ),
      deleteReason: null,
    };
  }
  if (isProjectDeleteSkillError(error)) {
    return {
      message: skillFailureReasonMessage(
        error.reason,
        resolve,
        error.message.trim() || null,
        fallback,
      ),
      deleteReason: error.reason,
    };
  }
  const displayed = errorDisplayMessage(error, resolve);
  const tag =
    typeof error === "object" && error !== null && "_tag" in error
      ? String((error as { _tag?: unknown })._tag ?? "")
      : "";
  if (
    unsupportedRpcMessage &&
    (tag === "RpcClientError" || (displayed !== null && UNSUPPORTED_RPC_PATTERN.test(displayed)))
  ) {
    return { message: unsupportedRpcMessage, deleteReason: null };
  }
  return { message: displayed || fallback, deleteReason: null };
}

export function SkillManagerDialog(props: {
  open: boolean;
  initialTab: SkillManagerTab;
  environmentId: EnvironmentId;
  providerDriver: ProviderDriverKind;
  providerInstanceId: ProviderInstanceId | undefined;
  providerDisplayName: string;
  cwd: string | null;
  skills: ReadonlyArray<ServerProviderSkill>;
  onOpenChange: (open: boolean) => void;
  onInsertSkill?: ((skill: ServerProviderSkill) => void) | undefined;
  onViewInstructions?: ((skillPath: string) => void) | undefined;
}) {
  const gt = useGT();
  const locale = useLocale();
  const messages = useMessages();
  const normalizedLocale = normalizeSkillLocaleKey(locale);

  const [tab, setTab] = useState<SkillManagerTab>(props.initialTab);
  const [previousOpen, setPreviousOpen] = useState(props.open);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterKind, setFilterKind] = useState<SkillFilterKind>("all");
  const [showSourceGuide, setShowSourceGuide] = useState(false);
  const [editingSkillKey, setEditingSkillKey] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [pendingDeleteRow, setPendingDeleteRow] = useState<SkillManagerRow | null>(null);
  const [statusNotice, setStatusNotice] = useState<{
    readonly variant: "success" | "error";
    readonly text: string;
  } | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isMutating, setIsMutating] = useState(false);

  const skillSupport = getProviderProjectSkillSupport(props.providerDriver, messages);
  const [createRoot, setCreateRoot] = useState<WorkspaceSkillRoot | null>(skillSupport.defaultRoot);
  const [createSlug, setCreateSlug] = useState("");
  const [createDisplayName, setCreateDisplayName] = useState("");
  const [createDescription, setCreateDescription] = useState("");
  const [createInstructions, setCreateInstructions] = useState("");

  const [importRoot, setImportRoot] = useState<WorkspaceSkillRoot | null>(skillSupport.defaultRoot);
  const [importSourcePath, setImportSourcePath] = useState("");
  const [importRawMarkdown, setImportRawMarkdown] = useState("");
  const [importSlug, setImportSlug] = useState("");
  const [importDisplayName, setImportDisplayName] = useState("");
  const [importDescription, setImportDescription] = useState("");
  const [importInstructions, setImportInstructions] = useState("");
  const [importBlockedKeys, setImportBlockedKeys] = useState<ReadonlyArray<string>>([]);
  const [importDroppedKeys, setImportDroppedKeys] = useState<ReadonlyArray<string>>([]);
  const [importMalformed, setImportMalformed] = useState(false);
  const [isLoadingImportPath, setIsLoadingImportPath] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (props.open !== previousOpen) {
    setPreviousOpen(props.open);
    if (props.open) {
      setTab(props.initialTab);
      setStatusNotice(null);
      setEditingSkillKey(null);
      setPendingDeleteRow(null);
      setCreateRoot(skillSupport.defaultRoot);
      setImportRoot(skillSupport.defaultRoot);
    }
  }

  const effectiveCreateRoot =
    createRoot && skillSupport.roots.includes(createRoot) ? createRoot : skillSupport.defaultRoot;
  const effectiveImportRoot =
    importRoot && skillSupport.roots.includes(importRoot) ? importRoot : skillSupport.defaultRoot;

  const canCreateSkill = useAtomValue(
    projectEnvironment.createSkill.permissionAtom(props.environmentId),
  );
  const canDeleteSkill = useAtomValue(
    projectEnvironment.deleteSkill.permissionAtom(props.environmentId),
  );
  const canReadWorkspaceFiles = useEnvironmentScope(props.environmentId, AuthFilesystemReadScope);
  const canRefreshProviders = useAtomValue(
    serverEnvironment.refreshProviders.permissionAtom(props.environmentId),
  );

  const skillScope = {
    environmentId: props.environmentId,
    providerDriver: props.providerDriver,
  };
  const workspaceScope = props.cwd ? { environmentId: props.environmentId, cwd: props.cwd } : null;

  const hiddenSkillKeyList = useHiddenSkillKeys(skillScope);
  const hiddenSkillKeys = new Set(hiddenSkillKeyList);
  const localizedOverrides = useSkillLocalizedOverrides();
  const createdWorkspaceSkills = useCreatedWorkspaceSkills(workspaceScope);

  const dedupedSkills = dedupeProviderSkillsByName(props.skills);
  const allRows: ReadonlyArray<SkillManagerRow> = dedupedSkills.map((skill) => {
    const target: ComposerSkillTargetIdentity = {
      environmentId: props.environmentId,
      providerDriver: props.providerDriver,
      cwd: props.cwd,
      skill,
    };
    const targetKey = composerSkillTargetKey(target);
    const presentation = resolveProviderSkillPresentation(skill, {
      resolve: messages,
      customOverride: localizedOverrides[targetKey]?.[normalizedLocale] ?? null,
      cwd: props.cwd,
      providerDisplayName: props.providerDisplayName,
    });
    const invocable = isProviderSkillUserInvocable(skill);
    const hidden = invocable && hiddenSkillKeys.has(targetKey);
    const relativePath = presentation.origin.workspaceSkillTarget?.relativePath ?? null;
    const isCreatedHere =
      relativePath !== null &&
      createdWorkspaceSkills.some((entry) => entry.relativePath === relativePath);
    return {
      skill,
      target,
      targetKey,
      presentation,
      invocable,
      hidden,
      isCreatedHere,
    };
  });

  const hiddenRows = allRows.filter((row) => row.hidden);
  const hiddenCount = hiddenRows.length;
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredRows = allRows.filter((row) => {
    if (filterKind === "visible" && (!row.invocable || row.hidden)) return false;
    if (filterKind === "hidden" && !row.hidden) return false;
    if (
      filterKind !== "all" &&
      filterKind !== "visible" &&
      filterKind !== "hidden" &&
      row.presentation.origin.sourceKind !== filterKind
    ) {
      return false;
    }
    if (!normalizedQuery) return true;
    const haystack = [
      ...row.presentation.searchTerms,
      row.skill.path,
      row.presentation.origin.workspaceRelativePath ?? "",
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(normalizedQuery);
  });

  const resetImportFields = () => {
    setImportRawMarkdown("");
    setImportSlug("");
    setImportDisplayName("");
    setImportDescription("");
    setImportInstructions("");
    setImportBlockedKeys([]);
    setImportDroppedKeys([]);
    setImportMalformed(false);
  };

  const refreshSkills = async () => {
    if (!props.providerInstanceId || !canRefreshProviders) return;
    setIsRefreshing(true);
    const result = await runAtomCommand(
      appAtomRegistry,
      serverEnvironment.refreshProviders,
      {
        environmentId: props.environmentId,
        input: {
          instanceId: props.providerInstanceId,
          ...(props.cwd ? { cwd: props.cwd } : {}),
          fresh: true,
        },
      },
      { reportFailure: false },
    );
    setIsRefreshing(false);
    if (result._tag === "Failure") {
      setStatusNotice({
        variant: "error",
        text: gt`Could not refresh skills from the active provider.`,
      });
    }
  };

  const startEditingLabel = (row: SkillManagerRow) => {
    const existing = localizedOverrides[row.targetKey]?.[normalizedLocale];
    setEditingSkillKey(row.targetKey);
    setEditTitle(existing?.title ?? row.presentation.title);
    setEditDescription(existing?.description ?? row.presentation.description);
    setStatusNotice(null);
  };

  const saveLabelOverride = (target: ComposerSkillTargetIdentity) => {
    useComposerSkillsStore.getState().setLocalizedOverride({
      target,
      locale: normalizedLocale,
      title: editTitle,
      description: editDescription,
    });
    setEditingSkillKey(null);
    setStatusNotice({
      variant: "success",
      text: gt`Saved display label for the current language. The skill file and $id were not modified.`,
    });
  };

  const resetLabelOverride = (target: ComposerSkillTargetIdentity) => {
    useComposerSkillsStore.getState().clearLocalizedOverride(target, normalizedLocale);
    setEditingSkillKey(null);
    setStatusNotice({
      variant: "success",
      text: gt`Restored the default display label for this skill.`,
    });
  };

  const applyImportedMarkdown = (rawText: string, fallbackFileName?: string): boolean => {
    if (utf8ByteLength(rawText) > MAX_IMPORT_SKILL_BYTES) {
      resetImportFields();
      setStatusNotice({
        variant: "error",
        text: gt`That skill file exceeds the 256 KB import limit. Copy it manually into your project skill folder instead.`,
      });
      return false;
    }
    setImportRawMarkdown(rawText);
    const parsed = parseImportedSkillMarkdown(rawText, fallbackFileName);
    setImportSlug(parsed.slug);
    setImportDisplayName("");
    setImportDescription(parsed.description);
    setImportInstructions(parsed.instructions);
    setImportBlockedKeys(parsed.blockedFrontmatterKeys);
    setImportDroppedKeys(parsed.droppedMetadataKeys);
    setImportMalformed(parsed.malformedFrontmatter);
    return !parsed.malformedFrontmatter && parsed.blockedFrontmatterKeys.length === 0;
  };

  const handleLoadImportPath = async () => {
    const trimmedPath = importSourcePath.trim();
    if (!props.cwd || !trimmedPath) return;
    if (!canReadWorkspaceFiles) {
      setStatusNotice({
        variant: "error",
        text: gt`File-read permission is required to load a skill from a path in this environment.`,
      });
      return;
    }
    setIsLoadingImportPath(true);
    setStatusNotice(null);
    const result = await executeAtomQuery(
      appAtomRegistry,
      projectEnvironment.readFile({
        environmentId: props.environmentId,
        input: { cwd: props.cwd, relativePath: trimmedPath },
      }),
      { refresh: true, signal: AbortSignal.timeout(15_000) },
    );
    setIsLoadingImportPath(false);
    if (result._tag === "Failure") {
      resetImportFields();
      const formatted = formatSkillCommandError(
        result,
        messages,
        gt`Could not read that file. Check the path and file read permission.`,
      );
      setStatusNotice({
        variant: "error",
        text: formatted.message,
      });
      return;
    }
    if (result.value.exists === false) {
      resetImportFields();
      setStatusNotice({
        variant: "error",
        text: gt`That skill file was not found.`,
      });
      return;
    }
    if (result.value.truncated) {
      resetImportFields();
      setStatusNotice({
        variant: "error",
        text: gt`That skill file was truncated because it is too large to import safely. Copy it manually into your project skill folder instead.`,
      });
      return;
    }
    const importable = applyImportedMarkdown(result.value.contents, trimmedPath);
    if (importable) {
      setStatusNotice({
        variant: "success",
        text: gt`Loaded skill contents for review. Saving creates a copy in your project skill folder without altering the source file.`,
      });
    }
  };

  const handleImportFileSelected = (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_IMPORT_SKILL_BYTES) {
      resetImportFields();
      setStatusNotice({
        variant: "error",
        text: gt`That skill file exceeds the 256 KB import limit. Copy it manually into your project skill folder instead.`,
      });
      return;
    }
    void file.text().then(
      (contents) => {
        const importable = applyImportedMarkdown(contents, file.name);
        if (importable) {
          setStatusNotice({
            variant: "success",
            text: gt`Parsed ${{ fileName: file.name }}. Review the skill ID and folder, then save.`,
          });
        }
      },
      () => {
        resetImportFields();
        setStatusNotice({
          variant: "error",
          text: gt`Could not read the selected file.`,
        });
      },
    );
  };

  const importHasBlockingFidelityIssue = importMalformed || importBlockedKeys.length > 0;

  const submitCreateOrImport = async (mode: "create" | "import") => {
    const root = mode === "create" ? effectiveCreateRoot : effectiveImportRoot;
    const rawSlug = mode === "create" ? createSlug : importSlug;
    const slug = sanitizeSkillSlug(rawSlug);
    const displayName = (mode === "create" ? createDisplayName : importDisplayName).trim();
    const description = (mode === "create" ? createDescription : importDescription).trim();
    const instructions = (mode === "create" ? createInstructions : importInstructions).trim();

    if (mode === "import" && importHasBlockingFidelityIssue) {
      setStatusNotice({
        variant: "error",
        text: gt`Cannot import this SKILL.md without dropping behavior-controlling frontmatter. Copy the original file directly into your project skill folder instead.`,
      });
      return;
    }
    if (!props.cwd || !root) {
      setStatusNotice({
        variant: "error",
        text: gt`Open a project workspace with a supported provider before saving a skill.`,
      });
      return;
    }
    if (!canCreateSkill) {
      setStatusNotice({
        variant: "error",
        text: gt`This session does not have permission to write files in this environment.`,
      });
      return;
    }
    if (!slug || !WORKSPACE_SKILL_SLUG_PATTERN.test(slug)) {
      setStatusNotice({
        variant: "error",
        text: gt`Enter a valid skill ID using letters, numbers, hyphens, or underscores (for example: release-notes).`,
      });
      return;
    }
    if (!description || !instructions) {
      setStatusNotice({
        variant: "error",
        text: gt`Provide both a concise purpose and instructions for this skill.`,
      });
      return;
    }

    setIsMutating(true);
    setStatusNotice(null);
    const result = await runAtomCommand(
      appAtomRegistry,
      projectEnvironment.createSkill,
      {
        environmentId: props.environmentId,
        input: {
          cwd: props.cwd,
          root,
          slug,
          description,
          instructions,
        },
      },
      { reportFailure: false },
    );
    setIsMutating(false);

    if (result._tag === "Failure") {
      const formatted = formatSkillCommandError(
        result,
        messages,
        gt`Could not save the skill. Check for duplicate names or write permissions.`,
        gt`This environment's server does not support creating project skills yet. Update the server or add SKILL.md directly on that host.`,
      );
      setStatusNotice({
        variant: "error",
        text: formatted.message,
      });
      return;
    }

    useComposerSkillsStore.getState().recordCreatedSkill(
      { environmentId: props.environmentId, cwd: props.cwd },
      {
        root: result.value.root,
        slug: result.value.slug,
        relativePath: result.value.relativePath,
      },
    );
    if (displayName && displayName.toLowerCase() !== result.value.slug.toLowerCase()) {
      useComposerSkillsStore.getState().setLocalizedOverride({
        target: {
          environmentId: props.environmentId,
          providerDriver: props.providerDriver,
          cwd: props.cwd,
          skill: {
            name: result.value.slug,
            path: result.value.path,
            scope: "project",
          },
        },
        locale: normalizedLocale,
        title: displayName,
        description,
      });
    }

    if (mode === "create") {
      setCreateSlug("");
      setCreateDisplayName("");
      setCreateDescription("");
      setCreateInstructions("");
    } else {
      setImportSourcePath("");
      resetImportFields();
    }

    await refreshSkills();
    setTab("list");
    setFilterKind("all");
    setSearchQuery("");
    setStatusNotice({
      variant: "success",
      text: gt`Saved $${{ slug: result.value.slug }} to ${{ path: result.value.relativePath }}.`,
    });
  };

  const confirmDeleteSkill = async () => {
    const targetRow = pendingDeleteRow;
    const workspaceTarget = targetRow?.presentation.origin.workspaceSkillTarget;
    if (!targetRow || !workspaceTarget || !props.cwd || !canDeleteSkill) {
      setPendingDeleteRow(null);
      return;
    }

    setIsMutating(true);
    setStatusNotice(null);
    const result = await runAtomCommand(
      appAtomRegistry,
      projectEnvironment.deleteSkill,
      {
        environmentId: props.environmentId,
        input: {
          cwd: props.cwd,
          root: workspaceTarget.root,
          slug: workspaceTarget.slug,
        },
      },
      { reportFailure: false },
    );
    setIsMutating(false);
    setPendingDeleteRow(null);

    if (result._tag === "Failure") {
      const formatted = formatSkillCommandError(
        result,
        messages,
        gt`Could not delete that skill folder.`,
        gt`This environment's server does not support deleting project skills yet. Update the server or use Hide instead.`,
      );
      if (
        formatted.deleteReason === "unmanaged" ||
        formatted.deleteReason === "modified" ||
        formatted.deleteReason === "not-found"
      ) {
        useComposerSkillsStore
          .getState()
          .removeCreatedSkill(
            { environmentId: props.environmentId, cwd: props.cwd },
            workspaceTarget.relativePath,
          );
      }
      setStatusNotice({
        variant: "error",
        text: formatted.message,
      });
      return;
    }

    const store = useComposerSkillsStore.getState();
    store.removeCreatedSkill(
      { environmentId: props.environmentId, cwd: props.cwd },
      workspaceTarget.relativePath,
    );
    store.setSkillHidden(targetRow.target, false);
    await refreshSkills();
    setStatusNotice({
      variant: "success",
      text: gt`Deleted ${{ path: result.value.relativePath }}.`,
    });
  };

  const writeBlockedMessage = !props.cwd
    ? gt`Open a project workspace to create or import a project skill.`
    : !skillSupport.supported
      ? (skillSupport.unsupportedReason ??
        gt`This provider does not support local project skill folders.`)
      : !canCreateSkill
        ? gt`This session does not have file-write permission for this environment. You can still hide skills or customize local display labels.`
        : null;

  const createPreviewSlug = sanitizeSkillSlug(createSlug);
  const importPreviewSlug = sanitizeSkillSlug(importSlug);

  return (
    <>
      <Dialog
        open={props.open}
        onOpenChange={(nextOpen) => {
          if (isMutating && !nextOpen) return;
          props.onOpenChange(nextOpen);
        }}
      >
        <DialogPopup className="max-w-2xl">
          <DialogHeader>
            <div className="flex flex-wrap items-center justify-between gap-2 pe-8">
              <DialogTitle>
                <T>Manage skills</T>
              </DialogTitle>
              <div className="flex items-center gap-1.5">
                <Badge variant="secondary">{props.providerDisplayName}</Badge>
                {props.providerInstanceId && canRefreshProviders ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={isRefreshing}
                    onClick={() => void refreshSkills()}
                  >
                    <RefreshIcon refreshing={isRefreshing} />
                    <T>Refresh</T>
                  </Button>
                ) : null}
              </div>
            </div>
            <DialogDescription>
              <T>
                Understand where each skill comes from, customize display names for your language,
                hide unused entries, or create and import project skills.
              </T>
            </DialogDescription>
            <div className="flex flex-wrap items-center gap-1.5 pt-2">
              <Button
                type="button"
                size="xs"
                variant={tab === "list" ? "default" : "outline"}
                onClick={() => {
                  setTab("list");
                  setStatusNotice(null);
                }}
              >
                <T>
                  Installed (<Var>{allRows.length}</Var>)
                </T>
              </Button>
              <Button
                type="button"
                size="xs"
                variant={tab === "create" ? "default" : "outline"}
                onClick={() => {
                  setTab("create");
                  setStatusNotice(null);
                }}
              >
                <PlusIcon aria-hidden="true" />
                <T>Create skill</T>
              </Button>
              <Button
                type="button"
                size="xs"
                variant={tab === "import" ? "default" : "outline"}
                onClick={() => {
                  setTab("import");
                  setStatusNotice(null);
                }}
              >
                <UploadIcon aria-hidden="true" />
                <T>Import skill</T>
              </Button>
            </div>
          </DialogHeader>

          <DialogPanel>
            {statusNotice ? (
              <Alert variant={statusNotice.variant} size="compact">
                <AlertDescription>{statusNotice.text}</AlertDescription>
              </Alert>
            ) : null}

            {tab === "list" ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-44 flex-1">
                    <Input
                      type="search"
                      size="sm"
                      value={searchQuery}
                      onChange={(event) => setSearchQuery(event.target.value)}
                      placeholder={gt`Search by localized name, $id, source, or path`}
                      aria-label={gt`Search skills`}
                    />
                  </div>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => setShowSourceGuide((value) => !value)}
                  >
                    <InfoIcon aria-hidden="true" />
                    <T>Source guide</T>
                  </Button>
                  {hiddenCount > 0 ? (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        useComposerSkillsStore.getState().restoreHiddenSkills(
                          skillScope,
                          hiddenRows.map((row) => row.targetKey),
                        );
                        setStatusNotice({
                          variant: "success",
                          text: gt`Restored all hidden skills to the $ menu.`,
                        });
                      }}
                    >
                      <RotateCcwIcon aria-hidden="true" />
                      <T>
                        Restore hidden (<Var>{hiddenCount}</Var>)
                      </T>
                    </Button>
                  ) : null}
                </div>

                {showSourceGuide ? (
                  <div className="space-y-1.5 rounded-lg border border-border/70 bg-muted/35 p-3 text-xs">
                    <p className="font-medium">
                      <T>What do skill sources mean?</T>
                    </p>
                    <div className="grid gap-1.5 sm:grid-cols-2">
                      {SOURCE_LEGEND_KINDS.map((kind) => {
                        const copy = getSkillSourceCopy(kind, messages);
                        return (
                          <div key={kind} className="space-y-0.5">
                            <span className="font-medium">{copy.skillBadge}</span>
                            <p className="text-secondary-label">{copy.explanation}</p>
                          </div>
                        );
                      })}
                    </div>
                    <p className="border-t border-border/60 pt-1.5 text-secondary-label">
                      <T>
                        Hide only removes a skill from your $ and / menus without touching any
                        files. Delete permanently removes a skill folder you created or imported in
                        this workspace.
                      </T>
                    </p>
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center gap-1">
                  {(
                    [
                      { key: "all", label: gt`All` },
                      { key: "visible", label: gt`Visible` },
                      {
                        key: "hidden",
                        label: gt`Hidden (${{ count: hiddenCount }})`,
                      },
                      { key: "repo", label: getSkillSourceCopy("repo", messages).badge },
                      { key: "project", label: getSkillSourceCopy("project", messages).badge },
                      { key: "app", label: getSkillSourceCopy("app", messages).badge },
                      { key: "personal", label: getSkillSourceCopy("personal", messages).badge },
                      { key: "system", label: getSkillSourceCopy("system", messages).badge },
                    ] as const
                  ).map((filter) => (
                    <Button
                      key={filter.key}
                      type="button"
                      size="xs"
                      variant={filterKind === filter.key ? "secondary" : "ghost"}
                      onClick={() => setFilterKind(filter.key)}
                    >
                      {filter.label}
                    </Button>
                  ))}
                </div>

                {filteredRows.length === 0 ? (
                  <div className="space-y-2 rounded-lg border border-dashed border-border p-5 text-center text-xs text-secondary-label">
                    <p>
                      {allRows.length === 0
                        ? gt`No skills are available for this provider and workspace yet.`
                        : gt`No skills match the current filter.`}
                    </p>
                    <div className="flex flex-wrap justify-center gap-2">
                      {filterKind !== "all" || searchQuery.trim() ? (
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          onClick={() => {
                            setFilterKind("all");
                            setSearchQuery("");
                          }}
                        >
                          <T>Clear filters</T>
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        size="xs"
                        variant="default"
                        onClick={() => setTab("create")}
                      >
                        <PlusIcon aria-hidden="true" />
                        <T>Create skill</T>
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {filteredRows.map((row) => {
                      const sourceCopy = getSkillSourceCopy(
                        row.presentation.origin.sourceKind,
                        messages,
                      );
                      const isEditing = editingSkillKey === row.targetKey;
                      const canSafelyDelete =
                        row.isCreatedHere &&
                        row.presentation.origin.workspaceSkillTarget !== null &&
                        canDeleteSkill;
                      const pluginSummary =
                        row.presentation.origin.pluginName &&
                        row.presentation.origin.bundleName &&
                        row.presentation.origin.bundleName !== row.presentation.origin.pluginName
                          ? `${row.presentation.origin.pluginName} (${row.presentation.origin.bundleName})`
                          : row.presentation.origin.pluginName;
                      return (
                        <div
                          key={row.targetKey}
                          className="space-y-2 rounded-lg border border-border/75 bg-card/50 p-3 text-xs"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-medium text-sm text-foreground">
                                  {row.presentation.title}
                                </span>
                                <Badge variant="secondary" size="sm">
                                  {sourceCopy.skillBadge}
                                </Badge>
                                {row.presentation.source === "custom" ? (
                                  <Badge variant="info" size="sm">
                                    <T>Custom label</T>
                                  </Badge>
                                ) : null}
                                {row.hidden ? (
                                  <Badge variant="warning" size="sm">
                                    <T>Hidden</T>
                                  </Badge>
                                ) : null}
                                {!row.skill.enabled ? (
                                  <Badge variant="outline" size="sm">
                                    <T>Disabled</T>
                                  </Badge>
                                ) : row.skill.userInvocable === false ? (
                                  <Badge variant="outline" size="sm">
                                    <T>Agent only</T>
                                  </Badge>
                                ) : null}
                              </div>
                              <p className="text-secondary-label leading-relaxed">
                                {row.presentation.description ||
                                  gt`No description provided by this skill.`}
                              </p>
                            </div>

                            <div className="flex shrink-0 flex-wrap items-center gap-1">
                              {row.invocable && !row.hidden && props.onInsertSkill ? (
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="default"
                                  onClick={() => {
                                    props.onInsertSkill?.(row.skill);
                                    props.onOpenChange(false);
                                  }}
                                >
                                  <T>Use</T>
                                </Button>
                              ) : null}
                              {row.invocable ? (
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="outline"
                                  onClick={() =>
                                    useComposerSkillsStore
                                      .getState()
                                      .setSkillHidden(row.target, !row.hidden)
                                  }
                                >
                                  {row.hidden ? (
                                    <>
                                      <EyeIcon aria-hidden="true" />
                                      <T>Restore</T>
                                    </>
                                  ) : (
                                    <>
                                      <EyeOffIcon aria-hidden="true" />
                                      <T>Hide</T>
                                    </>
                                  )}
                                </Button>
                              ) : null}
                              <Button
                                type="button"
                                size="xs"
                                variant="ghost"
                                onClick={() =>
                                  isEditing ? setEditingSkillKey(null) : startEditingLabel(row)
                                }
                              >
                                <PencilIcon aria-hidden="true" />
                                <T>Label</T>
                              </Button>
                              {row.presentation.origin.canViewInstructions &&
                              props.onViewInstructions ? (
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="ghost"
                                  onClick={() => {
                                    props.onViewInstructions?.(row.skill.path);
                                    props.onOpenChange(false);
                                  }}
                                >
                                  <FileCode2Icon aria-hidden="true" />
                                  <T>View</T>
                                </Button>
                              ) : null}
                              {canSafelyDelete ? (
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="destructive-outline"
                                  disabled={isMutating}
                                  onClick={() => setPendingDeleteRow(row)}
                                >
                                  <Trash2Icon aria-hidden="true" />
                                  <T>Delete</T>
                                </Button>
                              ) : null}
                            </div>
                          </div>

                          <div className="space-y-0.5 border-t border-border/50 pt-2 text-2xs text-secondary-label">
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                              <span>
                                <T>
                                  ID:{" "}
                                  <code className="font-mono">
                                    $<Var>{row.skill.name}</Var>
                                  </code>
                                </T>
                              </span>
                              {row.presentation.origin.rawDisplayName &&
                              row.presentation.origin.rawDisplayName.toLowerCase() !==
                                row.skill.name.toLowerCase() &&
                              row.presentation.hasOriginalDiff ? (
                                <span>
                                  <T>
                                    Original: <Var>{row.presentation.origin.rawDisplayName}</Var>
                                  </T>
                                </span>
                              ) : null}
                              {pluginSummary ? (
                                <span>
                                  <T>
                                    Plugin: <Var>{pluginSummary}</Var>
                                  </T>
                                </span>
                              ) : null}
                              <span>{sourceCopy.scopeSummary}</span>
                            </div>
                            {!row.presentation.origin.isVirtualPath ? (
                              <p className="break-all font-mono opacity-80">
                                {row.presentation.origin.workspaceRelativePath ?? row.skill.path}
                              </p>
                            ) : (
                              <p className="opacity-80">
                                <T>
                                  Managed directly by the provider runtime (no local file path).
                                </T>
                              </p>
                            )}
                            {!canSafelyDelete && row.invocable ? (
                              <p className="opacity-75">
                                {row.isCreatedHere && !canDeleteSkill
                                  ? gt`File-write permission is required to delete this skill folder.`
                                  : gt`External, built-in, or pre-existing repository skills cannot be deleted here. Use Hide to remove them from your $ menu.`}
                              </p>
                            ) : null}
                          </div>

                          {isEditing ? (
                            <div className="space-y-2 rounded-md border border-border/70 bg-muted/30 p-2.5">
                              <p className="text-2xs text-secondary-label">
                                <T>
                                  Customize how this skill appears in the current app language. Your
                                  changes stay local and never modify SKILL.md or $id.
                                </T>
                              </p>
                              <div className="space-y-1.5">
                                <Label htmlFor={`skill-label-${row.skill.name}`}>
                                  <T>Display name</T>
                                </Label>
                                <Input
                                  id={`skill-label-${row.skill.name}`}
                                  size="sm"
                                  value={editTitle}
                                  onChange={(event) => setEditTitle(event.target.value)}
                                  placeholder={row.presentation.title}
                                />
                              </div>
                              <div className="space-y-1.5">
                                <Label htmlFor={`skill-desc-${row.skill.name}`}>
                                  <T>Short description</T>
                                </Label>
                                <Input
                                  id={`skill-desc-${row.skill.name}`}
                                  size="sm"
                                  value={editDescription}
                                  onChange={(event) => setEditDescription(event.target.value)}
                                  placeholder={
                                    row.presentation.origin.rawDescription ??
                                    gt`Brief purpose shown in the $ menu`
                                  }
                                />
                              </div>
                              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                {row.presentation.source === "custom" ? (
                                  <Button
                                    type="button"
                                    size="xs"
                                    variant="ghost"
                                    onClick={() => resetLabelOverride(row.target)}
                                  >
                                    <RotateCcwIcon aria-hidden="true" />
                                    <T>Restore default</T>
                                  </Button>
                                ) : (
                                  <span />
                                )}
                                <div className="flex items-center gap-1.5">
                                  <Button
                                    type="button"
                                    size="xs"
                                    variant="outline"
                                    onClick={() => setEditingSkillKey(null)}
                                  >
                                    <T>Cancel</T>
                                  </Button>
                                  <Button
                                    type="button"
                                    size="xs"
                                    variant="default"
                                    onClick={() => saveLabelOverride(row.target)}
                                  >
                                    <T>Save label</T>
                                  </Button>
                                </div>
                              </div>
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : null}

            {tab === "create" ? (
              <div className="space-y-3">
                {writeBlockedMessage ? (
                  <Alert variant="warning" size="compact">
                    <AlertTitle>
                      <T>Cannot create project skill here</T>
                    </AlertTitle>
                    <AlertDescription>{writeBlockedMessage}</AlertDescription>
                  </Alert>
                ) : null}

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="create-skill-slug">
                      <T>Skill ID ($name)</T>
                    </Label>
                    <Input
                      id="create-skill-slug"
                      size="sm"
                      font="mono"
                      disabled={Boolean(writeBlockedMessage)}
                      value={createSlug}
                      onChange={(event) => setCreateSlug(event.target.value)}
                      placeholder={gt`e.g. release-notes`}
                    />
                    <p className="text-2xs text-secondary-label">
                      <T>
                        Invocation ID:{" "}
                        <code className="font-mono">
                          $<Var>{createPreviewSlug || "skill-id"}</Var>
                        </code>
                      </T>
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="create-skill-display-name">
                      <T>Display name (optional, current language)</T>
                    </Label>
                    <Input
                      id="create-skill-display-name"
                      size="sm"
                      disabled={Boolean(writeBlockedMessage)}
                      value={createDisplayName}
                      onChange={(event) => setCreateDisplayName(event.target.value)}
                      placeholder={gt`e.g. Release Notes Helper`}
                    />
                  </div>
                </div>

                {skillSupport.roots.length > 0 && effectiveCreateRoot ? (
                  <div className="space-y-1.5">
                    <Label>
                      <T>Workspace folder</T>
                    </Label>
                    <div className="flex flex-wrap items-center gap-2">
                      {skillSupport.roots.length > 1 ? (
                        <Select
                          value={effectiveCreateRoot}
                          onValueChange={(value) => {
                            if (value) setCreateRoot(value);
                          }}
                        >
                          <SelectTrigger size="sm" disabled={Boolean(writeBlockedMessage)}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectPopup>
                            {skillSupport.roots.map((root) => (
                              <SelectItem key={root} value={root}>
                                {root}
                              </SelectItem>
                            ))}
                          </SelectPopup>
                        </Select>
                      ) : (
                        <Badge variant="outline">{effectiveCreateRoot}</Badge>
                      )}
                      <span className="break-all font-mono text-2xs text-secondary-label">
                        {`${effectiveCreateRoot}/${createPreviewSlug || "<skill-id>"}/SKILL.md`}
                      </span>
                    </div>
                  </div>
                ) : null}

                <div className="space-y-1.5">
                  <Label htmlFor="create-skill-description">
                    <T>Purpose</T>
                  </Label>
                  <Input
                    id="create-skill-description"
                    size="sm"
                    disabled={Boolean(writeBlockedMessage)}
                    value={createDescription}
                    onChange={(event) => setCreateDescription(event.target.value)}
                    placeholder={gt`Short explanation of when and how to use this skill`}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="create-skill-instructions">
                    <T>Instructions (Markdown)</T>
                  </Label>
                  <Textarea
                    id="create-skill-instructions"
                    size="sm"
                    rows={6}
                    disabled={Boolean(writeBlockedMessage)}
                    value={createInstructions}
                    onChange={(event) => setCreateInstructions(event.target.value)}
                    placeholder={gt`Write clear step-by-step instructions the agent should follow when this skill is invoked...`}
                  />
                </div>

                <div className="flex justify-end">
                  <Button
                    type="button"
                    size="sm"
                    variant="default"
                    disabled={Boolean(writeBlockedMessage) || isMutating}
                    onClick={() => void submitCreateOrImport("create")}
                  >
                    <PlusIcon aria-hidden="true" />
                    <T>Create and refresh skills</T>
                  </Button>
                </div>
              </div>
            ) : null}

            {tab === "import" ? (
              <div className="space-y-3">
                {writeBlockedMessage ? (
                  <Alert variant="warning" size="compact">
                    <AlertTitle>
                      <T>Cannot import project skill here</T>
                    </AlertTitle>
                    <AlertDescription>{writeBlockedMessage}</AlertDescription>
                  </Alert>
                ) : null}

                <div className="space-y-2 rounded-lg border border-border/70 bg-muted/25 p-3">
                  <p className="text-xs text-secondary-label">
                    <T>
                      Import an existing SKILL.md file from your computer, from a path in this
                      environment, or by pasting Markdown. Existing files will never be overwritten.
                    </T>
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".md,.markdown,text/markdown,text/plain"
                      className="hidden"
                      onChange={(event) => {
                        handleImportFileSelected(event.target.files?.[0]);
                        event.target.value = "";
                      }}
                    />
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={Boolean(writeBlockedMessage)}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <UploadIcon aria-hidden="true" />
                      <T>Choose SKILL.md file</T>
                    </Button>
                    <div className="flex min-w-52 flex-1 items-center gap-1.5">
                      <Input
                        size="sm"
                        font="mono"
                        disabled={
                          Boolean(writeBlockedMessage) ||
                          !canReadWorkspaceFiles ||
                          isLoadingImportPath
                        }
                        value={importSourcePath}
                        onChange={(event) => setImportSourcePath(event.target.value)}
                        placeholder={gt`Or load path (e.g. ~/skills/my-skill/SKILL.md)`}
                        aria-label={gt`Existing skill file path`}
                      />
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={
                          Boolean(writeBlockedMessage) ||
                          !canReadWorkspaceFiles ||
                          isLoadingImportPath ||
                          !importSourcePath.trim()
                        }
                        onClick={() => void handleLoadImportPath()}
                      >
                        <FolderOpenIcon aria-hidden="true" />
                        <T>Load</T>
                      </Button>
                    </div>
                  </div>
                  {!canReadWorkspaceFiles && !writeBlockedMessage ? (
                    <p className="text-2xs text-secondary-label">
                      <T>
                        File-read permission is required to load a path from this environment. You
                        can still choose a local file or paste Markdown below.
                      </T>
                    </p>
                  ) : null}
                </div>

                {importMalformed ? (
                  <Alert variant="error" size="compact">
                    <AlertTitle>
                      <T>Malformed SKILL.md frontmatter</T>
                    </AlertTitle>
                    <AlertDescription>
                      <T>
                        The YAML frontmatter opening delimiter (---) is not closed. Fix the
                        frontmatter before importing.
                      </T>
                    </AlertDescription>
                  </Alert>
                ) : importBlockedKeys.length > 0 ? (
                  <Alert variant="error" size="compact">
                    <AlertTitle>
                      <T>Cannot safely import restricted frontmatter</T>
                    </AlertTitle>
                    <AlertDescription>
                      <T>
                        This file sets behavior-controlling fields (
                        <code className="font-mono">
                          <Var>{importBlockedKeys.join(", ")}</Var>
                        </code>
                        ) that this importer does not preserve. Copy the original file directly into
                        your project skill folder so those restrictions remain intact.
                      </T>
                    </AlertDescription>
                  </Alert>
                ) : importDroppedKeys.length > 0 ? (
                  <Alert variant="info" size="compact">
                    <AlertDescription>
                      <T>
                        Additional frontmatter metadata (
                        <code className="font-mono">
                          <Var>{importDroppedKeys.join(", ")}</Var>
                        </code>
                        ) will not be copied into the imported SKILL.md.
                      </T>
                    </AlertDescription>
                  </Alert>
                ) : null}

                <div className="space-y-1.5">
                  <Label htmlFor="import-skill-markdown">
                    <T>Paste SKILL.md Markdown</T>
                  </Label>
                  <Textarea
                    id="import-skill-markdown"
                    size="sm"
                    rows={4}
                    disabled={Boolean(writeBlockedMessage)}
                    value={importRawMarkdown}
                    onChange={(event) => {
                      const next = event.target.value;
                      if (!next.trim()) {
                        resetImportFields();
                        return;
                      }
                      applyImportedMarkdown(next);
                    }}
                    placeholder={gt`Paste a SKILL.md file (YAML frontmatter + instructions) to auto-fill the fields below...`}
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="import-skill-slug">
                      <T>Skill ID ($name)</T>
                    </Label>
                    <Input
                      id="import-skill-slug"
                      size="sm"
                      font="mono"
                      disabled={Boolean(writeBlockedMessage)}
                      value={importSlug}
                      onChange={(event) => setImportSlug(event.target.value)}
                      placeholder={gt`e.g. code-audit`}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="import-skill-display-name">
                      <T>Display name (optional, current language)</T>
                    </Label>
                    <Input
                      id="import-skill-display-name"
                      size="sm"
                      disabled={Boolean(writeBlockedMessage)}
                      value={importDisplayName}
                      onChange={(event) => setImportDisplayName(event.target.value)}
                      placeholder={gt`Optional localized display name`}
                    />
                  </div>
                </div>

                {skillSupport.roots.length > 0 && effectiveImportRoot ? (
                  <div className="flex flex-wrap items-center gap-2 text-2xs text-secondary-label">
                    {skillSupport.roots.length > 1 ? (
                      <Select
                        value={effectiveImportRoot}
                        onValueChange={(value) => {
                          if (value) setImportRoot(value);
                        }}
                      >
                        <SelectTrigger size="sm" disabled={Boolean(writeBlockedMessage)}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectPopup>
                          {skillSupport.roots.map((root) => (
                            <SelectItem key={root} value={root}>
                              {root}
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                    ) : (
                      <Badge variant="outline">{effectiveImportRoot}</Badge>
                    )}
                    <span className="break-all font-mono">
                      {`${effectiveImportRoot}/${importPreviewSlug || "<skill-id>"}/SKILL.md`}
                    </span>
                  </div>
                ) : null}

                <div className="space-y-1.5">
                  <Label htmlFor="import-skill-description">
                    <T>Purpose</T>
                  </Label>
                  <Input
                    id="import-skill-description"
                    size="sm"
                    disabled={Boolean(writeBlockedMessage)}
                    value={importDescription}
                    onChange={(event) => setImportDescription(event.target.value)}
                    placeholder={gt`Short explanation of this skill`}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="import-skill-instructions">
                    <T>Instructions</T>
                  </Label>
                  <Textarea
                    id="import-skill-instructions"
                    size="sm"
                    rows={5}
                    disabled={Boolean(writeBlockedMessage)}
                    value={importInstructions}
                    onChange={(event) => setImportInstructions(event.target.value)}
                    placeholder={gt`Skill instructions to write into SKILL.md`}
                  />
                </div>

                <div className="flex justify-end">
                  <Button
                    type="button"
                    size="sm"
                    variant="default"
                    disabled={
                      Boolean(writeBlockedMessage) || isMutating || importHasBlockingFidelityIssue
                    }
                    onClick={() => void submitCreateOrImport("import")}
                  >
                    <UploadIcon aria-hidden="true" />
                    <T>Import into workspace</T>
                  </Button>
                </div>
              </div>
            ) : null}
          </DialogPanel>

          <DialogFooter variant="bare">
            <DialogClose render={<Button type="button" size="sm" variant="outline" />}>
              <T>Done</T>
            </DialogClose>
          </DialogFooter>
        </DialogPopup>
      </Dialog>

      <AlertDialog
        open={pendingDeleteRow !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDeleteRow(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>Delete skill from workspace?</T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pendingDeleteRow ? (
                <T>
                  This permanently deletes{" "}
                  <code className="font-mono">
                    <Var>
                      {pendingDeleteRow.presentation.origin.workspaceSkillTarget?.relativePath ??
                        pendingDeleteRow.skill.path}
                    </Var>
                  </code>{" "}
                  from your project folder. If you only want to remove it from the $ menu without
                  deleting files, choose Hide instead.
                </T>
              ) : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button type="button" size="sm" variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={isMutating}
              onClick={() => void confirmDeleteSkill()}
            >
              <T>Delete permanently</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
