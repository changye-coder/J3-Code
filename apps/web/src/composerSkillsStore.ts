import {
  clearSkillLocalizedOverrideInState,
  type ComposerSkillScope,
  type ComposerSkillsState,
  type ComposerSkillTargetIdentity,
  type ComposerSkillWorkspaceScope,
  type CreatedWorkspaceSkillRecord,
  EMPTY_COMPOSER_SKILLS_STATE,
  recordCreatedWorkspaceSkillInState,
  removeCreatedWorkspaceSkillInState,
  restoreHiddenTargetsInState,
  sanitizeComposerSkillsState,
  selectCreatedWorkspaceSkills,
  selectHiddenSkillKeys,
  setSkillHiddenInState,
  setSkillLocalizedOverrideInState,
} from "@t3tools/client-runtime/state/composer-skills";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "./lib/storage";

export const COMPOSER_SKILLS_STORAGE_KEY = "t3code:composer-skills:v1";

const composerSkillsStorage = resolveStorage(
  typeof window === "undefined" ? undefined : window.localStorage,
);

function readPersistedComposerSkillsState(): ComposerSkillsState | null {
  try {
    const raw = composerSkillsStorage.getItem(COMPOSER_SKILLS_STORAGE_KEY);
    if (typeof raw !== "string") return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const state = (parsed as { state?: unknown }).state;
    if (!state || typeof state !== "object" || Array.isArray(state)) return null;
    return sanitizeComposerSkillsState(state);
  } catch {
    return null;
  }
}

interface ComposerSkillsStoreState extends ComposerSkillsState {
  setSkillHidden: (target: ComposerSkillTargetIdentity, hidden: boolean) => void;
  restoreHiddenSkills: (scope: ComposerSkillScope, targetKeys?: ReadonlyArray<string>) => void;
  setLocalizedOverride: (input: {
    readonly target: ComposerSkillTargetIdentity;
    readonly locale: string;
    readonly title?: string | undefined;
    readonly description?: string | undefined;
  }) => void;
  clearLocalizedOverride: (target: ComposerSkillTargetIdentity, locale: string) => void;
  recordCreatedSkill: (
    scope: ComposerSkillWorkspaceScope,
    entry: Omit<CreatedWorkspaceSkillRecord, "createdAtMs">,
  ) => void;
  removeCreatedSkill: (scope: ComposerSkillWorkspaceScope, relativePath: string) => void;
}

export const useComposerSkillsStore = create<ComposerSkillsStoreState>()(
  persist(
    (set) => ({
      ...EMPTY_COMPOSER_SKILLS_STATE,
      setSkillHidden: (target, hidden) => {
        set((state) => {
          const base = readPersistedComposerSkillsState() ?? state;
          return setSkillHiddenInState(base, target, hidden);
        });
      },
      restoreHiddenSkills: (scope, targetKeys) => {
        set((state) => {
          const base = readPersistedComposerSkillsState() ?? state;
          return restoreHiddenTargetsInState(base, scope, targetKeys);
        });
      },
      setLocalizedOverride: (input) => {
        const nowMs = Date.now();
        set((state) => {
          const base = readPersistedComposerSkillsState() ?? state;
          return setSkillLocalizedOverrideInState(base, { ...input, nowMs });
        });
      },
      clearLocalizedOverride: (target, locale) => {
        set((state) => {
          const base = readPersistedComposerSkillsState() ?? state;
          return clearSkillLocalizedOverrideInState(base, target, locale);
        });
      },
      recordCreatedSkill: (scope, entry) => {
        const createdAtMs = Date.now();
        set((state) => {
          const base = readPersistedComposerSkillsState() ?? state;
          return recordCreatedWorkspaceSkillInState(base, scope, { ...entry, createdAtMs });
        });
      },
      removeCreatedSkill: (scope, relativePath) => {
        set((state) => {
          const base = readPersistedComposerSkillsState() ?? state;
          return removeCreatedWorkspaceSkillInState(base, scope, relativePath);
        });
      },
    }),
    {
      name: COMPOSER_SKILLS_STORAGE_KEY,
      version: 2,
      storage: createJSONStorage(() => composerSkillsStorage),
      migrate: (persistedState) => sanitizeComposerSkillsState(persistedState),
      partialize: (state): ComposerSkillsState => ({
        hiddenByScope: state.hiddenByScope,
        localizedOverrides: state.localizedOverrides,
        createdByWorkspace: state.createdByWorkspace,
      }),
      merge: (persistedState, currentState) => ({
        ...currentState,
        ...sanitizeComposerSkillsState(persistedState),
      }),
    },
  ),
);

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  const handleStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== COMPOSER_SKILLS_STORAGE_KEY) return;
    if (event.key === null) {
      useComposerSkillsStore.setState(EMPTY_COMPOSER_SKILLS_STATE);
      return;
    }
    void useComposerSkillsStore.persist.rehydrate();
  };
  window.addEventListener("storage", handleStorage);
  import.meta.hot?.dispose(() => window.removeEventListener("storage", handleStorage));
}

export function useHiddenSkillKeys(scope: ComposerSkillScope | null): ReadonlyArray<string> {
  return useComposerSkillsStore((state) => selectHiddenSkillKeys(state, scope));
}

export function useSkillLocalizedOverrides(): ComposerSkillsState["localizedOverrides"] {
  return useComposerSkillsStore((state) => state.localizedOverrides);
}

export function useCreatedWorkspaceSkills(
  scope: ComposerSkillWorkspaceScope | null,
): ReadonlyArray<CreatedWorkspaceSkillRecord> {
  return useComposerSkillsStore((state) => selectCreatedWorkspaceSkills(state, scope));
}
