import type { BotId } from "@t3tools/contracts/bot";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { isBotHomeChatThread } from "@t3tools/client-runtime/state/bot-home-work-view";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { msg, useMessages } from "gt-react";

import { type ComposerThreadTarget, useComposerDraftStore } from "../../composerDraftStore";
import { readThreadShell } from "../../state/entities";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { stackedThreadToast, toastManager } from "../ui/toast";

/** Sets an existing thread's Bot binding, and optionally its picked model, so the next turn runs on it. */
export function useApplyThreadBotPick() {
  const m = useMessages();
  const setBot = useOrchestrationCommand(threadEnvironment.setBot, {
    label: "change Bot",
  });
  return async (
    target: ComposerThreadTarget,
    botId: BotId | null,
    options?: { readonly includeModelSelection?: boolean },
  ) => {
    if (typeof target === "string") return;
    const shell = readThreadShell(target);
    if (shell !== null && isBotHomeChatThread(shell)) return;
    let pick: ModelSelection | undefined;
    if (options?.includeModelSelection === true) {
      const store = useComposerDraftStore.getState();
      const draft = store.draftsByThreadKey[scopedThreadKey(target)];
      if (!draft?.modelSelectionExplicit || !draft.activeProvider) return;
      pick = draft.modelSelectionByProvider[draft.activeProvider];
      if (pick === undefined) return;
    }
    const result = await setBot({
      environmentId: target.environmentId,
      input: {
        threadId: target.threadId,
        botId,
        ...(pick === undefined ? {} : { modelSelection: pick }),
      },
    });
    if (result._tag === "Success") {
      if (pick !== undefined) {
        useComposerDraftStore.getState().releaseModelSelection(target, pick);
      }
    } else if (result._tag === "Failure") {
      // Drop the local model override so the picker shows the thread's actual Bot/model.
      if (pick !== undefined) {
        useComposerDraftStore.getState().releaseModelSelection(target, pick);
      }
      if (isAtomCommandInterrupted(result)) return;
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: m(msg("Could not apply Bot selection")),
          description: m(
            msg`This Bot selection was not saved. ${{ detail: thrownErrorMessage(error, m) ?? m(msg("Try again.")) }}`,
          ),
        }),
      );
    }
  };
}
