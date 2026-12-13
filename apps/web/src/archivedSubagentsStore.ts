import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  sanitizeArchivedSubagentsByThreadKey,
  type ArchivedSubagentEntry,
  type ArchivedSubagentsByItemKey,
} from "@t3tools/client-runtime/state/subagent-archive";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "./lib/storage";

export const ARCHIVED_SUBAGENTS_STORAGE_KEY = "t3code:archived-subagents:v1";
const ARCHIVED_SUBAGENTS_STORAGE_VERSION = 1;

const EMPTY_ARCHIVED_SUBAGENTS: ArchivedSubagentsByItemKey = Object.freeze({});

const archivedSubagentsStorage = resolveStorage(
  typeof window !== "undefined" ? window.localStorage : undefined,
);

function readPersistedByThreadKey(): Record<string, Record<string, ArchivedSubagentEntry>> | null {
  try {
    const raw = archivedSubagentsStorage.getItem(ARCHIVED_SUBAGENTS_STORAGE_KEY);
    if (typeof raw !== "string") return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const state = (parsed as { state?: unknown }).state;
    if (!state || typeof state !== "object" || Array.isArray(state)) return null;
    return sanitizeArchivedSubagentsByThreadKey((state as { byThreadKey?: unknown }).byThreadKey);
  } catch {
    return null;
  }
}

interface ArchivedSubagentsStoreState {
  readonly byThreadKey: Readonly<Record<string, Readonly<Record<string, ArchivedSubagentEntry>>>>;
  readonly archiveSubagent: (
    ref: ScopedThreadRef,
    itemKey: string,
    entry: ArchivedSubagentEntry,
  ) => void;
  readonly restoreSubagent: (ref: ScopedThreadRef, itemKey: string) => void;
}

export const useArchivedSubagentsStore = create<ArchivedSubagentsStoreState>()(
  persist(
    (set) => ({
      byThreadKey: {},
      archiveSubagent: (ref, itemKey, entry) =>
        set((state) => {
          const base = readPersistedByThreadKey() ?? state.byThreadKey;
          const threadKey = scopedThreadKey(ref);
          const current = base[threadKey];
          const existing = current?.[itemKey];
          if (
            base === state.byThreadKey &&
            existing !== undefined &&
            existing.activityAtMs === entry.activityAtMs &&
            existing.subagentId === entry.subagentId &&
            existing.latestRunId === entry.latestRunId
          ) {
            return state;
          }
          return {
            byThreadKey: {
              ...base,
              [threadKey]: {
                ...current,
                [itemKey]: entry,
              },
            },
          };
        }),
      restoreSubagent: (ref, itemKey) =>
        set((state) => {
          const base = readPersistedByThreadKey() ?? state.byThreadKey;
          const threadKey = scopedThreadKey(ref);
          const current = base[threadKey];
          if (current === undefined || !Object.hasOwn(current, itemKey)) {
            return base === state.byThreadKey ? state : { byThreadKey: base };
          }
          const { [itemKey]: _removed, ...restItems } = current;
          if (Object.keys(restItems).length === 0) {
            const { [threadKey]: _removedThread, ...restThreads } = base;
            return { byThreadKey: restThreads };
          }
          return {
            byThreadKey: {
              ...base,
              [threadKey]: restItems,
            },
          };
        }),
    }),
    {
      name: ARCHIVED_SUBAGENTS_STORAGE_KEY,
      version: ARCHIVED_SUBAGENTS_STORAGE_VERSION,
      storage: createJSONStorage(() => archivedSubagentsStorage),
      partialize: (state) => ({
        byThreadKey: state.byThreadKey,
      }),
      merge: (persistedState, currentState) => {
        const persisted =
          persistedState && typeof persistedState === "object"
            ? (persistedState as { byThreadKey?: unknown })
            : undefined;
        return {
          ...currentState,
          byThreadKey: sanitizeArchivedSubagentsByThreadKey(persisted?.byThreadKey),
        };
      },
    },
  ),
);

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  const handleStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== ARCHIVED_SUBAGENTS_STORAGE_KEY) return;
    if (event.key === null) {
      useArchivedSubagentsStore.setState({ byThreadKey: {} });
      return;
    }
    void useArchivedSubagentsStore.persist.rehydrate();
  };
  window.addEventListener("storage", handleStorage);
  import.meta.hot?.dispose(() => window.removeEventListener("storage", handleStorage));
}

export function useArchivedSubagents(ref: ScopedThreadRef): ArchivedSubagentsByItemKey {
  const threadKey = scopedThreadKey(ref);
  return useArchivedSubagentsStore(
    (state) => state.byThreadKey[threadKey] ?? EMPTY_ARCHIVED_SUBAGENTS,
  );
}
