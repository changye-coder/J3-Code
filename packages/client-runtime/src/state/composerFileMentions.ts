import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProjectEntryKind } from "@t3tools/contracts/project";
import {
  type ComposerFileUserSignals,
  isSensitiveMentionPath,
  normalizeMentionRelativePath,
  normalizeWorkspaceRelativePathFromHost,
} from "@t3tools/shared/composerFileMentions";
import { isWindowsAbsolutePath } from "@t3tools/shared/path";

const COMPOSER_MENTION_MAX_PINNED = 24;
const COMPOSER_MENTION_MAX_RECENT_MENTIONED = 24;
const COMPOSER_MENTION_MAX_RECENT_OPENED = 24;
const COMPOSER_MENTION_MAX_WORKSPACES = 64;
const COMPOSER_MENTION_MAX_PRIORITY_PATHS = 64;

export interface ComposerMentionWorkspaceScope {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
}

export interface ComposerMentionPinnedEntry {
  readonly path: string;
  readonly kind: ProjectEntryKind;
  readonly pinnedAtMs: number;
}

export interface ComposerMentionUsageEntry {
  readonly path: string;
  readonly kind: ProjectEntryKind;
  readonly usedAtMs: number;
}

export interface ComposerMentionWorkspaceState {
  readonly pinned: ReadonlyArray<ComposerMentionPinnedEntry>;
  readonly recentMentioned: ReadonlyArray<ComposerMentionUsageEntry>;
  readonly recentOpened: ReadonlyArray<ComposerMentionUsageEntry>;
  readonly updatedAtMs: number;
}

export interface ComposerFileMentionsState {
  readonly workspaces: Readonly<Record<string, ComposerMentionWorkspaceState>>;
}

const EMPTY_COMPOSER_MENTION_WORKSPACE_STATE: ComposerMentionWorkspaceState = Object.freeze({
  pinned: Object.freeze([]),
  recentMentioned: Object.freeze([]),
  recentOpened: Object.freeze([]),
  updatedAtMs: 0,
});

export const EMPTY_COMPOSER_FILE_MENTIONS_STATE: ComposerFileMentionsState = Object.freeze({
  workspaces: Object.freeze({}),
});

function normalizeScopeCwd(cwd: string): string {
  const trimmed = cwd.trim();
  if (!trimmed) return "";
  if (/^[a-zA-Z]:[\\/]?$/.test(trimmed)) {
    return `${trimmed[0]!.toLowerCase()}:/`;
  }
  if (/^[\\/]+$/.test(trimmed)) return "/";
  const posix = trimmed.replaceAll("\\", "/").replace(/\/+$/g, "");
  return isWindowsAbsolutePath(posix) ? posix.toLowerCase() : posix;
}

function isCaseInsensitiveScope(scope: ComposerMentionWorkspaceScope): boolean {
  return isWindowsAbsolutePath(scope.cwd.trim());
}

function mentionPathKey(path: string, caseInsensitive: boolean): string {
  return caseInsensitive ? path.toLowerCase() : path;
}

function composerMentionWorkspaceKey(scope: ComposerMentionWorkspaceScope): string | null {
  const normalizedCwd = normalizeScopeCwd(scope.cwd);
  if (!scope.environmentId || !normalizedCwd) return null;
  return JSON.stringify([scope.environmentId, normalizedCwd]);
}

export function selectWorkspaceMentionState(
  state: ComposerFileMentionsState,
  scope: ComposerMentionWorkspaceScope | null,
): ComposerMentionWorkspaceState {
  if (!scope) return EMPTY_COMPOSER_MENTION_WORKSPACE_STATE;
  const key = composerMentionWorkspaceKey(scope);
  if (!key) return EMPTY_COMPOSER_MENTION_WORKSPACE_STATE;
  return state.workspaces[key] ?? EMPTY_COMPOSER_MENTION_WORKSPACE_STATE;
}

function isWorkspaceStateEmpty(workspace: ComposerMentionWorkspaceState): boolean {
  return (
    workspace.pinned.length === 0 &&
    workspace.recentMentioned.length === 0 &&
    workspace.recentOpened.length === 0
  );
}

function pruneExcessWorkspaces(
  workspaces: Record<string, ComposerMentionWorkspaceState>,
): Record<string, ComposerMentionWorkspaceState> {
  const keys = Object.keys(workspaces);
  if (keys.length <= COMPOSER_MENTION_MAX_WORKSPACES) return workspaces;
  const kept = [...keys]
    .sort(
      (left, right) => (workspaces[right]?.updatedAtMs ?? 0) - (workspaces[left]?.updatedAtMs ?? 0),
    )
    .slice(0, COMPOSER_MENTION_MAX_WORKSPACES);
  const next: Record<string, ComposerMentionWorkspaceState> = {};
  for (const key of kept) {
    next[key] = workspaces[key]!;
  }
  return next;
}

function withWorkspaceState(
  state: ComposerFileMentionsState,
  key: string,
  nextWorkspace: ComposerMentionWorkspaceState,
): ComposerFileMentionsState {
  const nextWorkspaces: Record<string, ComposerMentionWorkspaceState> = { ...state.workspaces };
  if (isWorkspaceStateEmpty(nextWorkspace)) {
    delete nextWorkspaces[key];
  } else {
    nextWorkspaces[key] = nextWorkspace;
  }
  return { workspaces: pruneExcessWorkspaces(nextWorkspaces) };
}

function sanitizeNormalizedPath(rawPath: string): string | null {
  const normalized = normalizeMentionRelativePath(rawPath);
  if (!normalized || isSensitiveMentionPath(normalized)) return null;
  return normalized;
}

function upsertUsageEntry(
  entries: ReadonlyArray<ComposerMentionUsageEntry>,
  entry: ComposerMentionUsageEntry,
  maxItems: number,
  caseInsensitive: boolean,
): ReadonlyArray<ComposerMentionUsageEntry> {
  const targetKey = mentionPathKey(entry.path, caseInsensitive);
  const deduped = entries.filter(
    (existing) => mentionPathKey(existing.path, caseInsensitive) !== targetKey,
  );
  return [entry, ...deduped].slice(0, maxItems);
}

export function togglePinnedMention(
  state: ComposerFileMentionsState,
  scope: ComposerMentionWorkspaceScope,
  input: {
    readonly path: string;
    readonly kind: ProjectEntryKind;
    readonly nowMs: number;
  },
): {
  readonly state: ComposerFileMentionsState;
  readonly pinned: boolean;
  readonly normalizedPath: string | null;
} {
  const key = composerMentionWorkspaceKey(scope);
  const normalizedPath = sanitizeNormalizedPath(input.path);
  if (!key || !normalizedPath) {
    return { state, pinned: false, normalizedPath: null };
  }
  const { nowMs } = input;
  const caseInsensitive = isCaseInsensitiveScope(scope);
  const targetKey = mentionPathKey(normalizedPath, caseInsensitive);
  const current = state.workspaces[key] ?? EMPTY_COMPOSER_MENTION_WORKSPACE_STATE;
  const alreadyPinned = current.pinned.some(
    (entry) => mentionPathKey(entry.path, caseInsensitive) === targetKey,
  );
  const nextPinned = alreadyPinned
    ? current.pinned.filter((entry) => mentionPathKey(entry.path, caseInsensitive) !== targetKey)
    : [
        { path: normalizedPath, kind: input.kind, pinnedAtMs: nowMs },
        ...current.pinned.filter(
          (entry) => mentionPathKey(entry.path, caseInsensitive) !== targetKey,
        ),
      ].slice(0, COMPOSER_MENTION_MAX_PINNED);

  return {
    state: withWorkspaceState(state, key, {
      ...current,
      pinned: nextPinned,
      updatedAtMs: nowMs,
    }),
    pinned: !alreadyPinned,
    normalizedPath,
  };
}

export function recordManualFileMention(
  state: ComposerFileMentionsState,
  scope: ComposerMentionWorkspaceScope,
  input: {
    readonly path: string;
    readonly kind: ProjectEntryKind;
    readonly nowMs: number;
  },
): ComposerFileMentionsState {
  const key = composerMentionWorkspaceKey(scope);
  const normalizedPath = sanitizeNormalizedPath(input.path);
  if (!key || !normalizedPath) return state;
  const { nowMs } = input;
  const caseInsensitive = isCaseInsensitiveScope(scope);
  const current = state.workspaces[key] ?? EMPTY_COMPOSER_MENTION_WORKSPACE_STATE;
  return withWorkspaceState(state, key, {
    ...current,
    recentMentioned: upsertUsageEntry(
      current.recentMentioned,
      { path: normalizedPath, kind: input.kind, usedAtMs: nowMs },
      COMPOSER_MENTION_MAX_RECENT_MENTIONED,
      caseInsensitive,
    ),
    updatedAtMs: nowMs,
  });
}

export function recordUserOpenedFileMention(
  state: ComposerFileMentionsState,
  scope: ComposerMentionWorkspaceScope,
  input: {
    readonly path: string;
    readonly nowMs: number;
  },
): ComposerFileMentionsState {
  const key = composerMentionWorkspaceKey(scope);
  if (!key) return state;
  const relative = normalizeWorkspaceRelativePathFromHost(input.path, scope.cwd);
  if (!relative || isSensitiveMentionPath(relative)) return state;
  const { nowMs } = input;
  const caseInsensitive = isCaseInsensitiveScope(scope);
  const current = state.workspaces[key] ?? EMPTY_COMPOSER_MENTION_WORKSPACE_STATE;
  return withWorkspaceState(state, key, {
    ...current,
    recentOpened: upsertUsageEntry(
      current.recentOpened,
      { path: relative, kind: "file", usedAtMs: nowMs },
      COMPOSER_MENTION_MAX_RECENT_OPENED,
      caseInsensitive,
    ),
    updatedAtMs: nowMs,
  });
}

export function pruneMissingMentionPaths(
  state: ComposerFileMentionsState,
  scope: ComposerMentionWorkspaceScope,
  missingPaths: ReadonlyArray<string>,
): ComposerFileMentionsState {
  if (missingPaths.length === 0) return state;
  const key = composerMentionWorkspaceKey(scope);
  if (!key) return state;
  const current = state.workspaces[key];
  if (!current) return state;
  const caseInsensitive = isCaseInsensitiveScope(scope);
  const missingSet = new Set<string>();
  for (const raw of missingPaths) {
    missingSet.add(mentionPathKey(raw, caseInsensitive));
    const normalized = normalizeMentionRelativePath(raw);
    if (normalized) missingSet.add(mentionPathKey(normalized, caseInsensitive));
  }
  const keep = <T extends { readonly path: string }>(entry: T) =>
    !missingSet.has(mentionPathKey(entry.path, caseInsensitive));
  const nextPinned = current.pinned.filter(keep);
  const nextMentioned = current.recentMentioned.filter(keep);
  const nextOpened = current.recentOpened.filter(keep);
  if (
    nextPinned.length === current.pinned.length &&
    nextMentioned.length === current.recentMentioned.length &&
    nextOpened.length === current.recentOpened.length
  ) {
    return state;
  }
  return withWorkspaceState(state, key, {
    ...current,
    pinned: nextPinned,
    recentMentioned: nextMentioned,
    recentOpened: nextOpened,
  });
}

export function collectComposerMentionPriorityPaths(
  workspace: ComposerMentionWorkspaceState,
  limit = COMPOSER_MENTION_MAX_PRIORITY_PATHS,
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  const push = (path: string) => {
    if (result.length >= limit || seen.has(path)) return;
    seen.add(path);
    result.push(path);
  };
  for (const entry of workspace.pinned) push(entry.path);
  for (const entry of workspace.recentMentioned) push(entry.path);
  for (const entry of workspace.recentOpened) push(entry.path);
  return result;
}

export function buildComposerMentionUserSignals(
  workspace: ComposerMentionWorkspaceState,
): ComposerFileUserSignals {
  const pinned = new Map<string, number>();
  for (const entry of workspace.pinned) {
    pinned.set(entry.path, entry.pinnedAtMs);
  }
  const recentMentioned = new Map<string, number>();
  for (const entry of workspace.recentMentioned) {
    recentMentioned.set(entry.path, entry.usedAtMs);
  }
  const recentOpened = new Map<string, number>();
  for (const entry of workspace.recentOpened) {
    recentOpened.set(entry.path, entry.usedAtMs);
  }
  return { pinned, recentMentioned, recentOpened };
}

function isValidKind(value: unknown): value is ProjectEntryKind {
  return value === "file" || value === "directory";
}

function finiteTimestamp(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

function sanitizePinnedList(raw: unknown): ComposerMentionPinnedEntry[] {
  if (!Array.isArray(raw)) return [];
  const result: ComposerMentionPinnedEntry[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if (typeof record.path !== "string") continue;
    const normalizedPath = sanitizeNormalizedPath(record.path);
    if (!normalizedPath || seen.has(normalizedPath)) continue;
    seen.add(normalizedPath);
    result.push({
      path: normalizedPath,
      kind: isValidKind(record.kind) ? record.kind : "file",
      pinnedAtMs: finiteTimestamp(record.pinnedAtMs),
    });
    if (result.length >= COMPOSER_MENTION_MAX_PINNED) break;
  }
  return result;
}

function sanitizeUsageList(raw: unknown, maxItems: number): ComposerMentionUsageEntry[] {
  if (!Array.isArray(raw)) return [];
  const result: ComposerMentionUsageEntry[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if (typeof record.path !== "string") continue;
    const normalizedPath = sanitizeNormalizedPath(record.path);
    if (!normalizedPath || seen.has(normalizedPath)) continue;
    seen.add(normalizedPath);
    result.push({
      path: normalizedPath,
      kind: isValidKind(record.kind) ? record.kind : "file",
      usedAtMs: finiteTimestamp(record.usedAtMs),
    });
    if (result.length >= maxItems) break;
  }
  return result;
}

function normalizePersistedWorkspaceKey(rawKey: string): string {
  try {
    const parsed: unknown = JSON.parse(rawKey);
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === "string" &&
      typeof parsed[1] === "string"
    ) {
      const normalizedCwd = normalizeScopeCwd(parsed[1]);
      if (parsed[0] && normalizedCwd) {
        return JSON.stringify([parsed[0], normalizedCwd]);
      }
    }
  } catch {
    // Keep non-JSON keys verbatim.
  }
  return rawKey;
}

export function sanitizeComposerFileMentionsState(raw: unknown): ComposerFileMentionsState {
  if (!raw || typeof raw !== "object") return EMPTY_COMPOSER_FILE_MENTIONS_STATE;
  const rawWorkspaces = (raw as Record<string, unknown>).workspaces;
  if (!rawWorkspaces || typeof rawWorkspaces !== "object" || Array.isArray(rawWorkspaces)) {
    return EMPTY_COMPOSER_FILE_MENTIONS_STATE;
  }
  const workspaces: Record<string, ComposerMentionWorkspaceState> = {};
  for (const [key, value] of Object.entries(rawWorkspaces)) {
    if (!value || typeof value !== "object") continue;
    const record = value as Record<string, unknown>;
    const workspace: ComposerMentionWorkspaceState = {
      pinned: sanitizePinnedList(record.pinned),
      recentMentioned: sanitizeUsageList(
        record.recentMentioned,
        COMPOSER_MENTION_MAX_RECENT_MENTIONED,
      ),
      recentOpened: sanitizeUsageList(record.recentOpened, COMPOSER_MENTION_MAX_RECENT_OPENED),
      updatedAtMs: finiteTimestamp(record.updatedAtMs),
    };
    if (!isWorkspaceStateEmpty(workspace)) {
      const normalizedKey = normalizePersistedWorkspaceKey(key);
      const existing = workspaces[normalizedKey];
      if (!existing || workspace.updatedAtMs >= existing.updatedAtMs) {
        workspaces[normalizedKey] = workspace;
      }
    }
  }
  return { workspaces: pruneExcessWorkspaces(workspaces) };
}
