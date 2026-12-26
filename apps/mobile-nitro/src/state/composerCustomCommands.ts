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
import * as Atom from "effect/reactivity/Atom";

import { randomUUID, t3Platform } from "../platform/native.ts";
import { appAtomRegistry } from "./registry.ts";

const CUSTOM_COMMANDS_FILE = "composer-custom-commands.json";

export const nitroCustomCommandsAtom = Atom.make<ComposerCustomCommandsState>(
  EMPTY_COMPOSER_CUSTOM_COMMANDS_STATE,
).pipe(Atom.keepAlive, Atom.withLabel("nitro:composer-custom-commands"));

let loadPromise: Promise<void> | undefined;
let loaded = false;
let writeQueue: Promise<void> = Promise.resolve();
let pendingMutations: Array<(state: ComposerCustomCommandsState) => ComposerCustomCommandsState> =
  [];

function enqueuePersist(next: ComposerCustomCommandsState): void {
  writeQueue = writeQueue
    .catch(() => undefined)
    .then(() => t3Platform().writeCacheFile(CUSTOM_COMMANDS_FILE, JSON.stringify(next)));
}

export function ensureNitroCustomCommandsLoaded(): Promise<void> {
  loadPromise ??= t3Platform()
    .readCacheFile(CUSTOM_COMMANDS_FILE)
    .catch(() => undefined)
    .then((raw) => {
      let base = EMPTY_COMPOSER_CUSTOM_COMMANDS_STATE;
      if (raw !== undefined) {
        try {
          const parsed: unknown = JSON.parse(raw);
          base = sanitizeComposerCustomCommandsState(parsed);
        } catch {
          // Ignore corrupted cache file and keep empty default.
        }
      }
      const queued = pendingMutations;
      pendingMutations = [];
      loaded = true;
      let merged = base;
      for (const mutate of queued) {
        merged = mutate(merged);
      }
      appAtomRegistry.set(nitroCustomCommandsAtom, merged);
      if (queued.length > 0) {
        enqueuePersist(merged);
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

function applyMutation(
  mutate: (state: ComposerCustomCommandsState) => ComposerCustomCommandsState,
): void {
  const optimistic = mutate(appAtomRegistry.get(nitroCustomCommandsAtom));
  appAtomRegistry.set(nitroCustomCommandsAtom, optimistic);
  if (!loaded) {
    pendingMutations.push(mutate);
    void ensureNitroCustomCommandsLoaded();
    return;
  }
  enqueuePersist(optimistic);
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
  const nowMs = Date.now();
  applyMutation((current) =>
    upsertCustomCommandInState(current, workspaceScope, {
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
}

export function deleteNitroCustomCommand(
  workspaceScope: CustomCommandWorkspaceScope | null,
  commandId: string,
  scope?: CustomCommandScopeKind,
): void {
  applyMutation((current) => deleteCustomCommandInState(current, workspaceScope, commandId, scope));
}
