import { createBotHomeEnvironmentAtoms } from "@t3tools/client-runtime/state/bot-home";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { BotId } from "@t3tools/contracts/bot";
import { create } from "zustand";

import { connectionAtomRuntime } from "../connection/runtime";

export const botHomeEnvironment = createBotHomeEnvironmentAtoms(connectionAtomRuntime);

export function botHomeResetKey(environmentId: EnvironmentId, botId: BotId): string {
  return `${environmentId}:${botId}`;
}

interface BotHomeResetStoreState {
  readonly pendingKeys: ReadonlySet<string>;
  readonly tryAcquire: (key: string) => boolean;
  readonly release: (key: string) => void;
}

/** Shared across header and sidebar so both reflect and guard the same per-Bot reset. */
export const useBotHomeResetStore = create<BotHomeResetStoreState>((set, get) => ({
  pendingKeys: new Set<string>(),
  tryAcquire: (key) => {
    if (get().pendingKeys.has(key)) return false;
    set((state) => {
      const next = new Set(state.pendingKeys);
      next.add(key);
      return { pendingKeys: next };
    });
    return true;
  },
  release: (key) =>
    set((state) => {
      if (!state.pendingKeys.has(key)) return state;
      const next = new Set(state.pendingKeys);
      next.delete(key);
      return { pendingKeys: next };
    }),
}));
