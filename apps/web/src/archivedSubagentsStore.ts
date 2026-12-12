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
          const threadKey = scopedThreadKey(ref);
          const current = state.byThreadKey[threadKey];
          const existing = current?.[itemKey];
          if (
            existing !== undefined &&
            existing.activityAtMs === entry.activityAtMs &&
            existing.subagentId === entry.subagentId &&
            existing.latestRunId === entry.latestRunId
          ) {
            return state;
          }
          return {
            byThreadKey: {
              ...state.byThreadKey,
              [threadKey]: {
                ...current,
                [itemKey]: entry,
              },
            },
          };
        }),
      restoreSubagent: (ref, itemKey) =>
        set((state) => {
          const threadKey = scopedThreadKey(ref);
          const current = state.byThreadKey[threadKey];
          if (current === undefined || !Object.hasOwn(current, itemKey)) {
            return state;
          }
          const { [itemKey]: _removed, ...restItems } = current;
          if (Object.keys(restItems).length === 0) {
            const { [threadKey]: _removedThread, ...restThreads } = state.byThreadKey;
            return { byThreadKey: restThreads };
          }
          return {
            byThreadKey: {
              ...state.byThreadKey,
              [threadKey]: restItems,
            },
          };
        }),
    }),
    {
      name: ARCHIVED_SUBAGENTS_STORAGE_KEY,
      version: ARCHIVED_SUBAGENTS_STORAGE_VERSION,
      storage: createJSONStorage(() =>
        resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
      ),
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

export function useArchivedSubagents(ref: ScopedThreadRef): ArchivedSubagentsByItemKey {
  const threadKey = scopedThreadKey(ref);
  return useArchivedSubagentsStore(
    (state) => state.byThreadKey[threadKey] ?? EMPTY_ARCHIVED_SUBAGENTS,
  );
}
