import {
  type ComposerCustomCommandsState,
  type CustomCommand,
  type CustomCommandParameter,
  type CustomCommandScopeKind,
  type CustomCommandWorkspaceScope,
  deleteCustomCommandInState,
  EMPTY_COMPOSER_CUSTOM_COMMANDS_STATE,
  sanitizeComposerCustomCommandsState,
  selectPersonalCustomCommands,
  selectWorkspaceCustomCommands,
  upsertCustomCommandInState,
} from "@t3tools/client-runtime/state/composer-custom-commands";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "./lib/storage";
import { randomUUID } from "./lib/utils";

export const COMPOSER_CUSTOM_COMMANDS_STORAGE_KEY = "t3code:composer-custom-commands:v1";

const composerCustomCommandsStorage = resolveStorage(
  typeof window === "undefined" ? undefined : window.localStorage,
);

function readPersistedComposerCustomCommandsState(): ComposerCustomCommandsState | null {
  try {
    const raw = composerCustomCommandsStorage.getItem(COMPOSER_CUSTOM_COMMANDS_STORAGE_KEY);
    if (typeof raw !== "string") return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const state = (parsed as { state?: unknown }).state;
    if (!state || typeof state !== "object" || Array.isArray(state)) return null;
    return sanitizeComposerCustomCommandsState(state);
  } catch {
    return null;
  }
}

interface ComposerCustomCommandsStoreState extends ComposerCustomCommandsState {
  upsertCustomCommand: (
    workspaceScope: CustomCommandWorkspaceScope | null,
    input: {
      readonly id?: string | undefined;
      readonly name: string;
      readonly description: string;
      readonly template: string;
      readonly parameters: ReadonlyArray<CustomCommandParameter>;
      readonly scope: CustomCommandScopeKind;
    },
  ) => string;
  deleteCustomCommand: (
    workspaceScope: CustomCommandWorkspaceScope | null,
    commandId: string,
    scope?: CustomCommandScopeKind,
  ) => void;
}

export const useComposerCustomCommandsStore = create<ComposerCustomCommandsStoreState>()(
  persist(
    (set) => ({
      ...EMPTY_COMPOSER_CUSTOM_COMMANDS_STATE,
      upsertCustomCommand: (workspaceScope, input) => {
        const id = input.id?.trim() || randomUUID();
        const nowMs = Date.now();
        set((state) => {
          const base = readPersistedComposerCustomCommandsState() ?? state;
          return upsertCustomCommandInState(base, workspaceScope, {
            id,
            name: input.name,
            description: input.description,
            template: input.template,
            parameters: input.parameters,
            scope: input.scope,
            nowMs,
          });
        });
        return id;
      },
      deleteCustomCommand: (workspaceScope, commandId, scope) => {
        set((state) => {
          const base = readPersistedComposerCustomCommandsState() ?? state;
          return deleteCustomCommandInState(base, workspaceScope, commandId, scope);
        });
      },
    }),
    {
      name: COMPOSER_CUSTOM_COMMANDS_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() => composerCustomCommandsStorage),
      partialize: (state): ComposerCustomCommandsState => ({
        personal: state.personal,
        byWorkspace: state.byWorkspace,
      }),
      merge: (persistedState, currentState) => ({
        ...currentState,
        ...sanitizeComposerCustomCommandsState(persistedState),
      }),
    },
  ),
);

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  const handleStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== COMPOSER_CUSTOM_COMMANDS_STORAGE_KEY) return;
    if (event.key === null) {
      useComposerCustomCommandsStore.setState(EMPTY_COMPOSER_CUSTOM_COMMANDS_STATE);
      return;
    }
    void useComposerCustomCommandsStore.persist.rehydrate();
  };
  window.addEventListener("storage", handleStorage);
  import.meta.hot?.dispose(() => window.removeEventListener("storage", handleStorage));
}

export function usePersonalCustomCommands(): ReadonlyArray<CustomCommand> {
  return useComposerCustomCommandsStore((state) => selectPersonalCustomCommands(state));
}

export function useWorkspaceCustomCommands(
  scope: CustomCommandWorkspaceScope | null,
): ReadonlyArray<CustomCommand> {
  return useComposerCustomCommandsStore((state) => selectWorkspaceCustomCommands(state, scope));
}
