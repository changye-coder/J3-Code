import { useAtomValue } from "@effect/atom-react";
import {
  type ComposerCustomCommandsState,
  type CustomCommandParameter,
  type CustomCommandScopeKind,
  type CustomCommandWorkspaceScope,
  deleteCustomCommandInState,
  EMPTY_COMPOSER_CUSTOM_COMMANDS_STATE,
  upsertCustomCommandInState,
} from "@t3tools/client-runtime/state/composer-custom-commands";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { uuidv4 } from "../lib/uuid";
import { appAtomRegistry } from "./atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "./preferences";

export function readMobileCustomCommandsState(): ComposerCustomCommandsState {
  const result = appAtomRegistry.get(mobilePreferencesAtom);
  if (!AsyncResult.isSuccess(result)) return EMPTY_COMPOSER_CUSTOM_COMMANDS_STATE;
  return result.value.composerCustomCommands ?? EMPTY_COMPOSER_CUSTOM_COMMANDS_STATE;
}

export function useMobileCustomCommandsState(): ComposerCustomCommandsState {
  return useAtomValue(mobilePreferencesAtom, (result) =>
    AsyncResult.isSuccess(result)
      ? (result.value.composerCustomCommands ?? EMPTY_COMPOSER_CUSTOM_COMMANDS_STATE)
      : EMPTY_COMPOSER_CUSTOM_COMMANDS_STATE,
  );
}

export function useMobileShowSkillsInSlashMenu(): boolean {
  return useAtomValue(mobilePreferencesAtom, (result) =>
    AsyncResult.isSuccess(result) ? result.value.showSkillsInSlashMenu === true : false,
  );
}

export function upsertMobileCustomCommand(
  workspaceScope: CustomCommandWorkspaceScope | null,
  input: {
    readonly id?: string | undefined;
    readonly name: string;
    readonly description: string;
    readonly template: string;
    readonly parameters: ReadonlyArray<CustomCommandParameter>;
    readonly scope: CustomCommandScopeKind;
  },
): string {
  const id = input.id?.trim() || uuidv4();
  const nowMs = Date.now();
  void runAtomCommand(
    appAtomRegistry,
    saveMobilePreferences,
    {
      transform: (current) => ({
        composerCustomCommands: upsertCustomCommandInState(
          current.composerCustomCommands ?? EMPTY_COMPOSER_CUSTOM_COMMANDS_STATE,
          workspaceScope,
          {
            id,
            name: input.name,
            description: input.description,
            template: input.template,
            parameters: input.parameters,
            scope: input.scope,
            nowMs,
          },
        ),
      }),
    },
    { reportFailure: false },
  );
  return id;
}

export function deleteMobileCustomCommand(
  workspaceScope: CustomCommandWorkspaceScope | null,
  commandId: string,
  scope?: CustomCommandScopeKind,
): void {
  void runAtomCommand(
    appAtomRegistry,
    saveMobilePreferences,
    {
      transform: (current) => ({
        composerCustomCommands: deleteCustomCommandInState(
          current.composerCustomCommands ?? EMPTY_COMPOSER_CUSTOM_COMMANDS_STATE,
          workspaceScope,
          commandId,
          scope,
        ),
      }),
    },
    { reportFailure: false },
  );
}
