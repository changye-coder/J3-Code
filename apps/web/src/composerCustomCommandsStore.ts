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
        set((state) =>
          upsertCustomCommandInState(state, workspaceScope, {
            id,
            name: input.name,
            description: input.description,
            template: input.template,
            parameters: input.parameters,
            scope: input.scope,
            nowMs,
          }),
        );
        return id;
      },
      deleteCustomCommand: (workspaceScope, commandId, scope) => {
        set((state) => deleteCustomCommandInState(state, workspaceScope, commandId, scope));
      },
    }),
    {
      name: COMPOSER_CUSTOM_COMMANDS_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() =>
        resolveStorage(typeof window === "undefined" ? undefined : window.localStorage),
      ),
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

export function usePersonalCustomCommands(): ReadonlyArray<CustomCommand> {
  return useComposerCustomCommandsStore((state) => selectPersonalCustomCommands(state));
}

export function useWorkspaceCustomCommands(
  scope: CustomCommandWorkspaceScope | null,
): ReadonlyArray<CustomCommand> {
  return useComposerCustomCommandsStore((state) => selectWorkspaceCustomCommands(state, scope));
}
