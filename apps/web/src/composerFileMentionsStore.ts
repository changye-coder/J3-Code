import type { ProjectEntryKind } from "@t3tools/contracts";
import {
  type ComposerFileMentionsState,
  type ComposerMentionWorkspaceScope,
  type ComposerMentionWorkspaceState,
  EMPTY_COMPOSER_FILE_MENTIONS_STATE,
  pruneMissingMentionPaths,
  recordManualFileMention,
  recordUserOpenedFileMention,
  sanitizeComposerFileMentionsState,
  selectWorkspaceMentionState,
  togglePinnedMention,
} from "@t3tools/client-runtime/state/composer-file-mentions";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "./lib/storage";

export const COMPOSER_FILE_MENTIONS_STORAGE_KEY = "t3code:composer-file-mentions:v1";

interface ComposerFileMentionsStoreState extends ComposerFileMentionsState {
  togglePin: (
    scope: ComposerMentionWorkspaceScope,
    input: { readonly path: string; readonly kind: ProjectEntryKind },
  ) => boolean;
  recordManualMention: (
    scope: ComposerMentionWorkspaceScope,
    input: { readonly path: string; readonly kind: ProjectEntryKind },
  ) => void;
  recordOpenedFile: (scope: ComposerMentionWorkspaceScope, path: string) => void;
  pruneMissingPaths: (
    scope: ComposerMentionWorkspaceScope,
    missingPaths: ReadonlyArray<string>,
  ) => void;
}

export const useComposerFileMentionsStore = create<ComposerFileMentionsStoreState>()(
  persist(
    (set) => ({
      ...EMPTY_COMPOSER_FILE_MENTIONS_STATE,
      togglePin: (scope, input) => {
        let nextPinned = false;
        const nowMs = Date.now();
        set((state) => {
          const result = togglePinnedMention(state, scope, { ...input, nowMs });
          nextPinned = result.pinned;
          return result.state;
        });
        return nextPinned;
      },
      recordManualMention: (scope, input) => {
        const nowMs = Date.now();
        set((state) => recordManualFileMention(state, scope, { ...input, nowMs }));
      },
      recordOpenedFile: (scope, path) => {
        const nowMs = Date.now();
        set((state) => recordUserOpenedFileMention(state, scope, { path, nowMs }));
      },
      pruneMissingPaths: (scope, missingPaths) => {
        if (missingPaths.length === 0) return;
        set((state) => pruneMissingMentionPaths(state, scope, missingPaths));
      },
    }),
    {
      name: COMPOSER_FILE_MENTIONS_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() =>
        resolveStorage(typeof window === "undefined" ? undefined : window.localStorage),
      ),
      partialize: (state): ComposerFileMentionsState => ({
        workspaces: state.workspaces,
      }),
      merge: (persistedState, currentState) => ({
        ...currentState,
        ...sanitizeComposerFileMentionsState(persistedState),
      }),
    },
  ),
);

export function useWorkspaceComposerFileMentions(
  scope: ComposerMentionWorkspaceScope | null,
): ComposerMentionWorkspaceState {
  return useComposerFileMentionsStore((state) => selectWorkspaceMentionState(state, scope));
}
