import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  deriveBotWorkPanelView,
  shouldAutoOpenBotWorkPanel,
} from "@t3tools/client-runtime/state/bot-home-work-view";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { BotId, CollaborationBotProfile, UnifiedSettings } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useBotWorkAutoOpen } from "~/hooks/useBotWorkAutoOpen";
import { applyProviderInstanceSettings, deriveProviderInstanceEntries } from "~/providerInstances";
import { selectActiveRightPanel, useRightPanelStore } from "~/rightPanelStore";
import { botHomeEnvironment, botHomeResetKey, useBotHomeResetStore } from "~/state/botHome";
import { useProjects, useQuietThreadShells } from "~/state/entities";
import { useEnvironmentProviders } from "~/state/environments";
import { useAtomCommand } from "~/state/use-atom-command";
import { buildThreadRouteParams } from "~/threadRoutes";

import { botAvatarModel, botAvatarProviderFromEntry, resolveBotProfileBadges } from "../botDisplay";
import { toastManager } from "../ui/toast";
import { BotHomeResetDialog } from "./BotHomeResetDialog";
import { ChatHeader, type ChatHeaderBotHomeProps } from "./ChatHeader";

type ChatHeaderProps = Parameters<typeof ChatHeader>[0];

/**
 * Only mounted for Bot Home Chats so regular threads never subscribe to the full thread list
 * or project list just to compute cross-project Bot work counts.
 */
export function BotHomeChatHeader(
  props: Omit<ChatHeaderProps, "botHome"> & {
    readonly botId: BotId | null;
    readonly fallbackModel: string | null;
    readonly settings: UnifiedSettings;
    readonly autoOpenEnabled: boolean;
  },
) {
  const { botId, fallbackModel, settings, autoOpenEnabled, ...headerProps } = props;
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const resetKey =
    botId === null ? null : botHomeResetKey(headerProps.activeThreadEnvironmentId, botId);
  const resetting = useBotHomeResetStore(
    (state) => resetKey !== null && state.pendingKeys.has(resetKey),
  );
  const threadRef = scopeThreadRef(
    headerProps.activeThreadEnvironmentId,
    headerProps.activeThreadId,
  );
  const threadShells = useQuietThreadShells(false);
  const projects = useProjects();
  const providers = useEnvironmentProviders().get(headerProps.activeThreadEnvironmentId);
  const canReset = useAtomValue(
    botHomeEnvironment.resetHomeThread.permissionAtom(headerProps.activeThreadEnvironmentId),
  );
  const resetHomeThread = useAtomCommand(botHomeEnvironment.resetHomeThread, {
    reportFailure: false,
  });
  const activeRightPanel = useRightPanelStore((state) =>
    selectActiveRightPanel(state.byThreadKey, threadRef),
  );

  const bot: CollaborationBotProfile | null =
    botId === null ? null : (settings.collaboration.bots[botId] ?? null);
  const entries = applyProviderInstanceSettings(
    deriveProviderInstanceEntries(providers ?? []),
    settings,
    null,
  );
  const modelEntry =
    bot?.modelSelection == null
      ? undefined
      : entries.find((entry) => entry.instanceId === bot.modelSelection?.instanceId);
  const badges = resolveBotProfileBadges(bot ? [bot] : [], entries);
  const view =
    botId === null
      ? null
      : deriveBotWorkPanelView({
          botId,
          homeThreadId: headerProps.activeThreadId,
          threadShells,
          projects,
          environmentId: headerProps.activeThreadEnvironmentId,
        });
  const attentionCount = view?.attention.length ?? 0;
  const workingCount = view?.working.length ?? 0;
  const shouldAutoOpen = view !== null && shouldAutoOpenBotWorkPanel(view);

  useBotWorkAutoOpen({
    threadRef,
    isBotHomeChat: true,
    shouldAutoOpen,
    enabled: autoOpenEnabled,
  });

  const executeReset = () => {
    if (botId === null || resetKey === null || !canReset) return;
    if (!useBotHomeResetStore.getState().tryAcquire(resetKey)) return;
    setConfirmResetOpen(false);
    void (async () => {
      const result = await resetHomeThread({
        environmentId: headerProps.activeThreadEnvironmentId,
        input: { botId, expectedThreadId: headerProps.activeThreadId },
      });
      useBotHomeResetStore.getState().release(resetKey);
      if (result._tag === "Success") {
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(
            scopeThreadRef(headerProps.activeThreadEnvironmentId, result.value.threadId),
          ),
        });
        toastManager.add({
          type: "success",
          title: gt`Started a fresh conversation`,
          description: gt`Conversation history was cleared. Memory is kept.`,
        });
      } else if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add({
          type: "error",
          title: gt`Could not reset Bot conversation`,
          description: thrownErrorMessage(error, messages) ?? gt`Try again.`,
        });
      }
    })();
  };

  const handleReset = () => {
    if (botId === null || resetting || !canReset) return;
    setConfirmResetOpen(true);
  };

  const handleToggleBotWork = () => {
    const store = useRightPanelStore.getState();
    const active = selectActiveRightPanel(store.byThreadKey, threadRef);
    if (active === "bot-work") {
      store.close(threadRef);
    } else {
      store.open(threadRef, "bot-work");
    }
  };

  const botHome: ChatHeaderBotHomeProps = {
    bot,
    badgeText: bot ? (badges.get(bot.id) ?? bot.avatar.badgeText ?? null) : null,
    model: bot ? botAvatarModel(bot, fallbackModel) : fallbackModel,
    provider: modelEntry ? botAvatarProviderFromEntry(modelEntry) : null,
    fallbackName: headerProps.activeThreadTitle || gt`Deleted Bot`,
    canReset: canReset && bot !== null && bot.enabled,
    resetting,
    onReset: handleReset,
    botWorkOpen: activeRightPanel === "bot-work",
    botWorkAttentionCount: attentionCount,
    botWorkActiveCount: attentionCount + workingCount,
    onToggleBotWork: handleToggleBotWork,
  };

  return (
    <>
      <ChatHeader {...headerProps} botHome={botHome} />
      <BotHomeResetDialog
        open={confirmResetOpen}
        botName={bot?.name ?? headerProps.activeThreadTitle ?? null}
        pending={resetting}
        onOpenChange={setConfirmResetOpen}
        onConfirm={executeReset}
      />
    </>
  );
}
