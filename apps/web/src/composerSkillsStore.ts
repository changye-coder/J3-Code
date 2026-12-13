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
        set((state) => setSkillHiddenInState(state, target, hidden));
      },
      restoreHiddenSkills: (scope, targetKeys) => {
        set((state) => restoreHiddenTargetsInState(state, scope, targetKeys));
      },
      setLocalizedOverride: (input) => {
        const nowMs = Date.now();
        set((state) => setSkillLocalizedOverrideInState(state, { ...input, nowMs }));
      },
      clearLocalizedOverride: (target, locale) => {
        set((state) => clearSkillLocalizedOverrideInState(state, target, locale));
      },
      recordCreatedSkill: (scope, entry) => {
        const createdAtMs = Date.now();
        set((state) => recordCreatedWorkspaceSkillInState(state, scope, { ...entry, createdAtMs }));
      },
      removeCreatedSkill: (scope, relativePath) => {
        set((state) => removeCreatedWorkspaceSkillInState(state, scope, relativePath));
      },
    }),
    {
      name: COMPOSER_SKILLS_STORAGE_KEY,
      version: 2,
      storage: createJSONStorage(() =>
        resolveStorage(typeof window === "undefined" ? undefined : window.localStorage),
      ),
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
