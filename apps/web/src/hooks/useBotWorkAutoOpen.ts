import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useEffect } from "react";

import { useRightPanelStore } from "../rightPanelStore";

/**
 * Decision 2A: when entering a Bot's Home Chat, auto-open `bot-work` if the bot has attention or
 * working cross-project tasks and the user has not manually overridden the right panel for this
 * thread in this session. When idle, collapses only a `bot-work` panel that was auto-opened.
 */
export function useBotWorkAutoOpen(input: {
  readonly threadRef: ScopedThreadRef | null;
  readonly isBotHomeChat: boolean;
  readonly shouldAutoOpen: boolean;
  readonly enabled: boolean;
}) {
  const { isBotHomeChat, shouldAutoOpen, enabled } = input;
  const environmentId = input.threadRef?.environmentId ?? null;
  const threadId = input.threadRef?.threadId ?? null;
  const threadKey = input.threadRef ? scopedThreadKey(input.threadRef) : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Decision 2A auto-opens or collapses an auto-opened bot-work right panel on Home Chat entry while respecting manual overrides
  useEffect(() => {
    if (
      !enabled ||
      !isBotHomeChat ||
      environmentId === null ||
      threadId === null ||
      threadKey === null
    ) {
      return;
    }
    const threadRef = scopeThreadRef(environmentId, threadId);
    const panels = useRightPanelStore.getState();
    const userActionRevision = panels.getUserActionRevision(threadRef);
    if (userActionRevision > 0) return;
    const current = panels.byThreadKey[threadKey];
    if (shouldAutoOpen) {
      if (current?.isOpen) return;
      panels.openProactive(threadRef, { kind: "bot-work", key: "auto" }, userActionRevision);
      return;
    }
    if (
      current?.isOpen &&
      current.activeSurfaceId === "bot-work" &&
      current.proactiveBotWorkKey === "auto"
    ) {
      panels.closeProactiveBotWork(threadRef);
    }
  }, [enabled, environmentId, isBotHomeChat, shouldAutoOpen, threadId, threadKey]);
}
