import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WORKSPACE_SKILL_ROOTS, WORKSPACE_SKILL_SLUG_PATTERN, type WorkspaceSkillRoot } from "@t3tools/contracts/project";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ServerProviderSkill } from "@t3tools/contracts/server";
import { isWindowsAbsolutePath } from "@t3tools/shared/path";

import { resolveProviderSkillSourceKind } from "../providerSkills.ts";
import type { SkillLocalizedOverride } from "../skillPresentation.ts";

const MAX_HIDDEN_SKILLS_PER_SCOPE = 256;
const MAX_HIDDEN_SCOPES = 64;
const MAX_LOCALIZED_SKILLS = 256;
const MAX_LOCALES_PER_SKILL = 12;
const MAX_CREATED_WORKSPACES = 64;
const MAX_CREATED_SKILLS_PER_WORKSPACE = 128;

const ALLOWED_ROOTS = new Set<string>(WORKSPACE_SKILL_ROOTS);

export interface ComposerSkillScope {
  readonly environmentId: EnvironmentId;
  readonly providerDriver: ProviderDriverKind;
}

export interface ComposerSkillWorkspaceScope {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
}

export interface ComposerSkillTargetIdentity {
  readonly environmentId: EnvironmentId;
  readonly providerDriver: ProviderDriverKind;
  readonly cwd: string | null;
  readonly skill: Pick<ServerProviderSkill, "name" | "path" | "scope">;
}

export interface CreatedWorkspaceSkillRecord {
  readonly root: WorkspaceSkillRoot;
  readonly slug: string;
  readonly relativePath: string;
  readonly createdAtMs: number;
}

export interface ComposerSkillsState {
  readonly hiddenByScope: Readonly<Record<string, ReadonlyArray<string>>>;
  readonly localizedOverrides: Readonly<
    Record<string, Readonly<Record<string, SkillLocalizedOverride>>>
  >;
  readonly createdByWorkspace: Readonly<Record<string, ReadonlyArray<CreatedWorkspaceSkillRecord>>>;
}

const EMPTY_HIDDEN_SKILL_KEYS: ReadonlyArray<string> = Object.freeze([]);
const EMPTY_CREATED_WORKSPACE_SKILLS: ReadonlyArray<CreatedWorkspaceSkillRecord> = Object.freeze(
  [],
);

export const EMPTY_COMPOSER_SKILLS_STATE: ComposerSkillsState = Object.freeze({
  hiddenByScope: Object.freeze({}),
  localizedOverrides: Object.freeze({}),
  createdByWorkspace: Object.freeze({}),
});

function normalizeSkillIdentityKey(skillName: string): string {
  return skillName.trim().toLowerCase();
}

export function normalizeSkillLocaleKey(locale: string): string {
  return locale.trim().toLowerCase();
}

function normalizeNormalizedPathForKey(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) return "";
  if (/^[a-zA-Z]:[\\/]?$/.test(trimmed)) {
    return `${trimmed[0]!.toLowerCase()}:/`;
  }
  if (/^[\\/]+$/.test(trimmed)) return "/";
  const posix = trimmed.replaceAll("\\", "/").replace(/\/+$/g, "");
  return isWindowsAbsolutePath(posix) ? posix.toLowerCase() : posix;
}

function composerSkillScopeKey(scope: ComposerSkillScope | null): string | null {
  if (!scope || !scope.environmentId || !scope.providerDriver) return null;
  return JSON.stringify([scope.environmentId, scope.providerDriver]);
}

function composerSkillWorkspaceScopeKey(scope: ComposerSkillWorkspaceScope | null): string | null {
  if (!scope || !scope.environmentId) return null;
  const normalizedCwd = normalizeNormalizedPathForKey(scope.cwd);
  if (!normalizedCwd) return null;
  return JSON.stringify([scope.environmentId, normalizedCwd]);
}

/**
 * Uniquely scopes a skill's local hide / localized-label state by environment, provider,
 * source kind, project cwd (for repo/project skills), normalized skill name, and canonical path.
 * Prevents same-named skills across projects or sources from colliding.
 */
export function composerSkillTargetKey(target: ComposerSkillTargetIdentity): string {
  const sourceKind = resolveProviderSkillSourceKind(target.skill);
  const normalizedName = normalizeSkillIdentityKey(target.skill.name);
  const normalizedPath = normalizeNormalizedPathForKey(target.skill.path);
  if (sourceKind === "repo" || sourceKind === "project") {
    const normalizedCwd = target.cwd ? normalizeNormalizedPathForKey(target.cwd) : "";
    return JSON.stringify([
      target.environmentId,
      target.providerDriver,
      "workspace",
      normalizedCwd,
      normalizedName,
      normalizedPath,
    ]);
  }
  return JSON.stringify([
    target.environmentId,
    target.providerDriver,
    sourceKind,
    normalizedName,
    normalizedPath,
  ]);
}

export function selectHiddenSkillKeys(
  state: ComposerSkillsState,
  scope: ComposerSkillScope | null,
): ReadonlyArray<string> {
  const key = composerSkillScopeKey(scope);
  if (!key) return EMPTY_HIDDEN_SKILL_KEYS;
  return state.hiddenByScope[key] ?? EMPTY_HIDDEN_SKILL_KEYS;
}

export function isSkillHiddenForTarget(
  state: ComposerSkillsState,
  target: ComposerSkillTargetIdentity,
): boolean {
  const scopeKey = composerSkillScopeKey({
    environmentId: target.environmentId,
    providerDriver: target.providerDriver,
  });
  if (!scopeKey) return false;
  const hidden = state.hiddenByScope[scopeKey];
  if (!hidden || hidden.length === 0) return false;
  return hidden.includes(composerSkillTargetKey(target));
}

export function setSkillHiddenInState(
  state: ComposerSkillsState,
  target: ComposerSkillTargetIdentity,
  hidden: boolean,
): ComposerSkillsState {
  const scopeKey = composerSkillScopeKey({
    environmentId: target.environmentId,
    providerDriver: target.providerDriver,
  });
  const targetKey = composerSkillTargetKey(target);
  if (!scopeKey || !targetKey) return state;

  const current = state.hiddenByScope[scopeKey] ?? [];
  const exists = current.includes(targetKey);
  if (hidden && exists) return state;
  if (!hidden && !exists) return state;

  const nextList = hidden
    ? [...current, targetKey].slice(-MAX_HIDDEN_SKILLS_PER_SCOPE)
    : current.filter((item) => item !== targetKey);

  const nextHiddenByScope: Record<string, ReadonlyArray<string>> = { ...state.hiddenByScope };
  if (nextList.length === 0) {
    delete nextHiddenByScope[scopeKey];
  } else {
    nextHiddenByScope[scopeKey] = nextList;
  }

  const keys = Object.keys(nextHiddenByScope);
  if (keys.length > MAX_HIDDEN_SCOPES) {
    for (const staleKey of keys.slice(0, keys.length - MAX_HIDDEN_SCOPES)) {
      delete nextHiddenByScope[staleKey];
    }
  }

  return {
    ...state,
    hiddenByScope: nextHiddenByScope,
  };
}

export function restoreHiddenTargetsInState(
  state: ComposerSkillsState,
  scope: ComposerSkillScope,
  targetKeys?: ReadonlyArray<string>,
): ComposerSkillsState {
  const scopeKey = composerSkillScopeKey(scope);
  if (!scopeKey || !(scopeKey in state.hiddenByScope)) return state;
  const nextHiddenByScope: Record<string, ReadonlyArray<string>> = { ...state.hiddenByScope };
  if (!targetKeys) {
    delete nextHiddenByScope[scopeKey];
  } else {
    const toRestore = new Set(targetKeys);
    const remaining = (state.hiddenByScope[scopeKey] ?? []).filter((key) => !toRestore.has(key));
    if (remaining.length === 0) {
      delete nextHiddenByScope[scopeKey];
    } else {
      nextHiddenByScope[scopeKey] = remaining;
    }
  }
  return {
    ...state,
    hiddenByScope: nextHiddenByScope,
  };
}

export function selectSkillLocalizedOverride(
  state: ComposerSkillsState,
  target: ComposerSkillTargetIdentity,
  locale: string,
): SkillLocalizedOverride | null {
  const targetKey = composerSkillTargetKey(target);
  const localeKey = normalizeSkillLocaleKey(locale);
  if (!targetKey || !localeKey) return null;
  return state.localizedOverrides[targetKey]?.[localeKey] ?? null;
}

export function setSkillLocalizedOverrideInState(
  state: ComposerSkillsState,
  input: {
    readonly target: ComposerSkillTargetIdentity;
    readonly locale: string;
    readonly title?: string | undefined;
    readonly description?: string | undefined;
    readonly nowMs: number;
  },
): ComposerSkillsState {
  const targetKey = composerSkillTargetKey(input.target);
  const localeKey = normalizeSkillLocaleKey(input.locale);
  if (!targetKey || !localeKey) return state;

  const title = input.title?.trim().slice(0, 120) || undefined;
  const description = input.description?.trim().slice(0, 400) || undefined;
  if (!title && !description) {
    return clearSkillLocalizedOverrideInState(state, input.target, input.locale);
  }

  const existingForSkill = state.localizedOverrides[targetKey] ?? {};
  const nextForSkill: Record<string, SkillLocalizedOverride> = {
    ...existingForSkill,
    [localeKey]: {
      ...(title ? { title } : {}),
      ...(description ? { description } : {}),
      updatedAtMs: input.nowMs,
    },
  };
  const localeKeys = Object.keys(nextForSkill);
  if (localeKeys.length > MAX_LOCALES_PER_SKILL) {
    for (const staleLocale of localeKeys
      .sort((a, b) => (nextForSkill[a]?.updatedAtMs ?? 0) - (nextForSkill[b]?.updatedAtMs ?? 0))
      .slice(0, localeKeys.length - MAX_LOCALES_PER_SKILL)) {
      delete nextForSkill[staleLocale];
    }
  }

  const nextOverrides: Record<string, Readonly<Record<string, SkillLocalizedOverride>>> = {
    ...state.localizedOverrides,
    [targetKey]: nextForSkill,
  };
  const skillKeys = Object.keys(nextOverrides);
  if (skillKeys.length > MAX_LOCALIZED_SKILLS) {
    for (const staleKey of skillKeys.slice(0, skillKeys.length - MAX_LOCALIZED_SKILLS)) {
      delete nextOverrides[staleKey];
    }
  }

  return {
    ...state,
    localizedOverrides: nextOverrides,
  };
}

export function clearSkillLocalizedOverrideInState(
  state: ComposerSkillsState,
  target: ComposerSkillTargetIdentity,
  locale: string,
): ComposerSkillsState {
  const targetKey = composerSkillTargetKey(target);
  const localeKey = normalizeSkillLocaleKey(locale);
  const existingForSkill = state.localizedOverrides[targetKey];
  if (!existingForSkill || !(localeKey in existingForSkill)) return state;

  const nextForSkill: Record<string, SkillLocalizedOverride> = { ...existingForSkill };
  delete nextForSkill[localeKey];
  const nextOverrides: Record<string, Readonly<Record<string, SkillLocalizedOverride>>> = {
    ...state.localizedOverrides,
  };
  if (Object.keys(nextForSkill).length === 0) {
    delete nextOverrides[targetKey];
  } else {
    nextOverrides[targetKey] = nextForSkill;
  }

  return {
    ...state,
    localizedOverrides: nextOverrides,
  };
}

export function selectCreatedWorkspaceSkills(
  state: ComposerSkillsState,
  scope: ComposerSkillWorkspaceScope | null,
): ReadonlyArray<CreatedWorkspaceSkillRecord> {
  const key = composerSkillWorkspaceScopeKey(scope);
  if (!key) return EMPTY_CREATED_WORKSPACE_SKILLS;
  return state.createdByWorkspace[key] ?? EMPTY_CREATED_WORKSPACE_SKILLS;
}

export function isCreatedWorkspaceSkillInScope(
  state: ComposerSkillsState,
  scope: ComposerSkillWorkspaceScope | null,
  relativePath: string | null,
): boolean {
  if (!scope || !relativePath) return false;
  return selectCreatedWorkspaceSkills(state, scope).some(
    (entry) => entry.relativePath === relativePath,
  );
}

export function recordCreatedWorkspaceSkillInState(
  state: ComposerSkillsState,
  scope: ComposerSkillWorkspaceScope,
  entry: CreatedWorkspaceSkillRecord,
): ComposerSkillsState {
  const key = composerSkillWorkspaceScopeKey(scope);
  if (!key) return state;
  const current = state.createdByWorkspace[key] ?? [];
  const filtered = current.filter((item) => item.relativePath !== entry.relativePath);
  const nextEntries = [entry, ...filtered].slice(0, MAX_CREATED_SKILLS_PER_WORKSPACE);
  const nextByWorkspace: Record<string, ReadonlyArray<CreatedWorkspaceSkillRecord>> = {
    ...state.createdByWorkspace,
    [key]: nextEntries,
  };
  const keys = Object.keys(nextByWorkspace);
  if (keys.length > MAX_CREATED_WORKSPACES) {
    for (const staleKey of keys.slice(0, keys.length - MAX_CREATED_WORKSPACES)) {
      delete nextByWorkspace[staleKey];
    }
  }
  return {
    ...state,
    createdByWorkspace: nextByWorkspace,
  };
}

export function removeCreatedWorkspaceSkillInState(
  state: ComposerSkillsState,
  scope: ComposerSkillWorkspaceScope,
  relativePath: string,
): ComposerSkillsState {
  const key = composerSkillWorkspaceScopeKey(scope);
  if (!key) return state;
  const current = state.createdByWorkspace[key];
  if (!current || current.length === 0) return state;
  const nextEntries = current.filter((item) => item.relativePath !== relativePath);
  if (nextEntries.length === current.length) return state;
  const nextByWorkspace: Record<string, ReadonlyArray<CreatedWorkspaceSkillRecord>> = {
    ...state.createdByWorkspace,
  };
  if (nextEntries.length === 0) {
    delete nextByWorkspace[key];
  } else {
    nextByWorkspace[key] = nextEntries;
  }
  return {
    ...state,
    createdByWorkspace: nextByWorkspace,
  };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function sanitizeComposerSkillsState(raw: unknown): ComposerSkillsState {
  if (!isPlainRecord(raw)) return EMPTY_COMPOSER_SKILLS_STATE;

  const hiddenByScope: Record<string, ReadonlyArray<string>> = {};
  if (isPlainRecord(raw.hiddenByScope)) {
    for (const [scopeKey, value] of Object.entries(raw.hiddenByScope).slice(0, MAX_HIDDEN_SCOPES)) {
      if (!Array.isArray(value)) continue;
      const cleaned = [
        ...new Set(
          value
            .filter((item): item is string => typeof item === "string")
            .map((item) => item.trim())
            .filter((item) => item.length > 0),
        ),
      ].slice(0, MAX_HIDDEN_SKILLS_PER_SCOPE);
      if (cleaned.length > 0) {
        hiddenByScope[scopeKey] = cleaned;
      }
    }
  }

  const localizedOverrides: Record<string, Readonly<Record<string, SkillLocalizedOverride>>> = {};
  if (isPlainRecord(raw.localizedOverrides)) {
    for (const [targetKey, localesValue] of Object.entries(raw.localizedOverrides).slice(
      0,
      MAX_LOCALIZED_SKILLS,
    )) {
      const normalizedTargetKey = targetKey.trim();
      if (!normalizedTargetKey || !isPlainRecord(localesValue)) continue;
      const cleanLocales: Record<string, SkillLocalizedOverride> = {};
      for (const [localeKey, entry] of Object.entries(localesValue).slice(
        0,
        MAX_LOCALES_PER_SKILL,
      )) {
        const normalizedLocale = normalizeSkillLocaleKey(localeKey);
        if (!normalizedLocale || !isPlainRecord(entry)) continue;
        const title = typeof entry.title === "string" ? entry.title.trim().slice(0, 120) : "";
        const description =
          typeof entry.description === "string" ? entry.description.trim().slice(0, 400) : "";
        if (!title && !description) continue;
        const updatedAtMs =
          typeof entry.updatedAtMs === "number" && Number.isFinite(entry.updatedAtMs)
            ? entry.updatedAtMs
            : 0;
        cleanLocales[normalizedLocale] = {
          ...(title ? { title } : {}),
          ...(description ? { description } : {}),
          updatedAtMs,
        };
      }
      if (Object.keys(cleanLocales).length > 0) {
        localizedOverrides[normalizedTargetKey] = cleanLocales;
      }
    }
  }

  const createdByWorkspace: Record<string, ReadonlyArray<CreatedWorkspaceSkillRecord>> = {};
  if (isPlainRecord(raw.createdByWorkspace)) {
    for (const [workspaceKey, entries] of Object.entries(raw.createdByWorkspace).slice(
      0,
      MAX_CREATED_WORKSPACES,
    )) {
      if (!Array.isArray(entries)) continue;
      const cleanEntries: CreatedWorkspaceSkillRecord[] = [];
      for (const entry of entries.slice(0, MAX_CREATED_SKILLS_PER_WORKSPACE)) {
        if (!isPlainRecord(entry)) continue;
        const root = typeof entry.root === "string" ? entry.root : "";
        const slug = typeof entry.slug === "string" ? entry.slug.trim() : "";
        if (!ALLOWED_ROOTS.has(root) || !WORKSPACE_SKILL_SLUG_PATTERN.test(slug)) continue;
        const relativePath = `${root}/${slug}/SKILL.md`;
        const createdAtMs =
          typeof entry.createdAtMs === "number" && Number.isFinite(entry.createdAtMs)
            ? entry.createdAtMs
            : 0;
        cleanEntries.push({
          root: root as WorkspaceSkillRoot,
          slug,
          relativePath,
          createdAtMs,
        });
      }
      if (cleanEntries.length > 0) {
        createdByWorkspace[workspaceKey] = cleanEntries;
      }
    }
  }

  return {
    hiddenByScope,
    localizedOverrides,
    createdByWorkspace,
  };
}
