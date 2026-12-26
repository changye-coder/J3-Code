import type { ProjectEntryKind } from "@t3tools/contracts/project";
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

const composerFileMentionsStorage = resolveStorage(
  typeof window === "undefined" ? undefined : window.localStorage,
);

function readPersistedComposerFileMentionsState(): ComposerFileMentionsState | null {
  try {
    const raw = composerFileMentionsStorage.getItem(COMPOSER_FILE_MENTIONS_STORAGE_KEY);
    if (typeof raw !== "string") return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const state = (parsed as { state?: unknown }).state;
    if (!state || typeof state !== "object" || Array.isArray(state)) return null;
    return sanitizeComposerFileMentionsState(state);
  } catch {
    return null;
  }
}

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
          const base = readPersistedComposerFileMentionsState() ?? state;
          const result = togglePinnedMention(base, scope, { ...input, nowMs });
          nextPinned = result.pinned;
          return result.state;
        });
        return nextPinned;
      },
      recordManualMention: (scope, input) => {
        const nowMs = Date.now();
        set((state) => {
          const base = readPersistedComposerFileMentionsState() ?? state;
          return recordManualFileMention(base, scope, { ...input, nowMs });
        });
      },
      recordOpenedFile: (scope, path) => {
        const nowMs = Date.now();
        set((state) => {
          const base = readPersistedComposerFileMentionsState() ?? state;
          return recordUserOpenedFileMention(base, scope, { path, nowMs });
        });
      },
      pruneMissingPaths: (scope, missingPaths) => {
        if (missingPaths.length === 0) return;
        set((state) => {
          const base = readPersistedComposerFileMentionsState() ?? state;
          return pruneMissingMentionPaths(base, scope, missingPaths);
        });
      },
    }),
    {
      name: COMPOSER_FILE_MENTIONS_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() => composerFileMentionsStorage),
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

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  const handleStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== COMPOSER_FILE_MENTIONS_STORAGE_KEY) return;
    if (event.key === null) {
      useComposerFileMentionsStore.setState(EMPTY_COMPOSER_FILE_MENTIONS_STATE);
      return;
    }
    void useComposerFileMentionsStore.persist.rehydrate();
  };
  window.addEventListener("storage", handleStorage);
  import.meta.hot?.dispose(() => window.removeEventListener("storage", handleStorage));
}

export function useWorkspaceComposerFileMentions(
  scope: ComposerMentionWorkspaceScope | null,
): ComposerMentionWorkspaceState {
  return useComposerFileMentionsStore((state) => selectWorkspaceMentionState(state, scope));
}
