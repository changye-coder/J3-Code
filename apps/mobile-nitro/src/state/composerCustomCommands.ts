import { useAtomValue } from "@effect/atom-react";
import {
  type ComposerCustomCommandsState,
  type CustomCommandParameter,
  type CustomCommandScopeKind,
  type CustomCommandWorkspaceScope,
  deleteCustomCommandInState,
  EMPTY_COMPOSER_CUSTOM_COMMANDS_STATE,
  sanitizeComposerCustomCommandsState,
  upsertCustomCommandInState,
} from "@t3tools/client-runtime/state/composer-custom-commands";
import { Atom } from "effect/reactivity";

import { randomUUID, t3Platform } from "../platform/native.ts";
import { appAtomRegistry } from "./registry.ts";

const CUSTOM_COMMANDS_FILE = "composer-custom-commands.json";

export const nitroCustomCommandsAtom = Atom.make<ComposerCustomCommandsState>(
  EMPTY_COMPOSER_CUSTOM_COMMANDS_STATE,
).pipe(Atom.keepAlive, Atom.withLabel("nitro:composer-custom-commands"));

let loadPromise: Promise<void> | undefined;
let writeQueue: Promise<void> = Promise.resolve();
let mutatedBeforeLoad = false;

export function ensureNitroCustomCommandsLoaded(): Promise<void> {
  loadPromise ??= t3Platform()
    .readCacheFile(CUSTOM_COMMANDS_FILE)
    .catch(() => undefined)
    .then((raw) => {
      if (mutatedBeforeLoad || raw === undefined) return;
      try {
        const parsed: unknown = JSON.parse(raw);
        appAtomRegistry.set(nitroCustomCommandsAtom, sanitizeComposerCustomCommandsState(parsed));
      } catch {
        // Ignore corrupted cache file and keep empty default.
      }
    });
  return loadPromise;
}

export function readNitroCustomCommandsState(): ComposerCustomCommandsState {
  void ensureNitroCustomCommandsLoaded();
  return appAtomRegistry.get(nitroCustomCommandsAtom);
}

export function useNitroCustomCommandsState(): ComposerCustomCommandsState {
  void ensureNitroCustomCommandsLoaded();
  return useAtomValue(nitroCustomCommandsAtom);
}

function persistState(next: ComposerCustomCommandsState): void {
  mutatedBeforeLoad = true;
  appAtomRegistry.set(nitroCustomCommandsAtom, next);
  writeQueue = writeQueue
    .catch(() => undefined)
    .then(() => t3Platform().writeCacheFile(CUSTOM_COMMANDS_FILE, JSON.stringify(next)));
}

export function upsertNitroCustomCommand(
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
  const id = input.id?.trim() || randomUUID();
  const next = upsertCustomCommandInState(readNitroCustomCommandsState(), workspaceScope, {
    id,
    name: input.name,
    description: input.description,
    template: input.template,
    parameters: input.parameters,
    scope: input.scope,
    nowMs: Date.now(),
  });
  persistState(next);
  return id;
}

export function deleteNitroCustomCommand(
  workspaceScope: CustomCommandWorkspaceScope | null,
  commandId: string,
  scope?: CustomCommandScopeKind,
): void {
  const next = deleteCustomCommandInState(
    readNitroCustomCommandsState(),
    workspaceScope,
    commandId,
    scope,
  );
  persistState(next);
}
