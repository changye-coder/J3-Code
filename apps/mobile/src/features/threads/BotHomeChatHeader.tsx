import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { deriveBotWorkPanelView } from "@t3tools/client-runtime/state/bot-home-work-view";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { CollaborationBotProfile } from "@t3tools/contracts/bot";
import { resolveBotAutoBadges } from "@t3tools/shared/botAvatars";
import { StackActions, useNavigation } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { useState, type ComponentProps } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { botHomeEnvironment } from "../../state/botHome";
import { useEnvironmentServerConfig, useProjects, useThreadShells } from "../../state/entities";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { ThreadHeader } from "./ThreadHeader";

type ThreadHeaderProps = ComponentProps<typeof ThreadHeader>;

/**
 * Only mounted for a Bot Home Chat, so regular threads never subscribe to the full thread list
 * and project list to compute cross-project work counts.
 */
export function BotHomeChatHeader(
  props: ThreadHeaderProps & {
    readonly thread: EnvironmentThreadShell;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const { thread, ...headerProps } = props;
  const environmentId = thread.environmentId;
  const botId = thread.botId ?? null;
  const config = useEnvironmentServerConfig(environmentId);
  const threadShells = useThreadShells();
  const projects = useProjects();
  const [resetting, setResetting] = useState(false);
  const canResetHome = useAtomValue(
    botHomeEnvironment.resetHomeThread.permissionAtom(environmentId),
  );
  const resetHomeThread = useAtomCommand(botHomeEnvironment.resetHomeThread, {
    reportFailure: false,
  });
  const botModeEnabled = config?.settings.botModeEnabled === true;
  const bot: CollaborationBotProfile | null =
    botId !== null ? (config?.settings.collaboration.bots[botId] ?? null) : null;
  const modelEntry =
    bot?.modelSelection === null || bot?.modelSelection === undefined
      ? undefined
      : config?.providers.find(
          (provider) => provider.instanceId === bot.modelSelection?.instanceId,
        );
  const driver =
    modelEntry?.driver ??
    (bot?.modelSelection === null || bot?.modelSelection === undefined
      ? null
      : (config?.settings.providerInstances[bot.modelSelection.instanceId]?.driver ?? null));
  const allBots = Object.values(config?.settings.collaboration.bots ?? {});
  const badgeText = bot
    ? (resolveBotAutoBadges(
        allBots.map((entry) => {
          const selection = entry.modelSelection;
          const entryDriver =
            selection === null
              ? null
              : (config?.providers.find((provider) => provider.instanceId === selection.instanceId)
                  ?.driver ??
                config?.settings.providerInstances[selection.instanceId]?.driver ??
                null);
          return {
            id: entry.id,
            avatar: entry.avatar,
            model: selection?.model ?? null,
            driver: entryDriver,
          };
        }),
      ).find((entry) => entry.id === bot.id)?.badgeText ?? null)
    : null;
  const view =
    botId === null
      ? null
      : deriveBotWorkPanelView({
          botId,
          homeThreadId: thread.id,
          threadShells,
          projects,
          environmentId,
        });
  const attentionCount = view?.attention.length ?? 0;
  const activeCount = attentionCount + (view?.working.length ?? 0);
  const canReset = canResetHome && bot !== null && bot.enabled;

  const performReset = async () => {
    if (
      botId === null ||
      resetting ||
      !canReset ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    )
      return;
    setResetting(true);
    const result = await resetHomeThread({
      environmentId,
      input: { botId, expectedThreadId: thread.id },
    });
    setResetting(false);
    if (result._tag === "Success") {
      selectDetail({
        name: "Thread",
        params: { environmentId, threadId: result.value.threadId },
      });
    } else if (!isAtomCommandInterrupted(result)) {
      Dialog.alert(
        gt`Could not reset Bot conversation`,
        errorDisplayMessage(squashAtomCommandFailure(result), m) ?? gt`Try again.`,
      );
    }
  };

  const handleReset = () => {
    if (!canReset || resetting) return;
    Dialog.confirm({
      title: gt`Reset conversation?`,
      message: gt`This clears the chat history and starts a fresh Bot Home Chat. The Bot's SOUL and memory are kept.`,
      confirmText: gt`Reset conversation`,
      destructive: true,
      onConfirm: () => void performReset(),
    });
  };

  const openBotWork = () => {
    navigation.dispatch(
      StackActions.push("ThreadBotWork", {
        environmentId,
        threadId: thread.id,
      }),
    );
  };

  if (!botModeEnabled) {
    return <ThreadHeader {...headerProps} thread={thread} />;
  }

  return (
    <ThreadHeader
      {...headerProps}
      botHome={{
        environmentId,
        botId,
        bot,
        badgeText: badgeText ?? bot?.avatar.badgeText ?? null,
        model: bot?.modelSelection?.model ?? thread.modelSelection.model,
        driver,
        provider:
          modelEntry === null || modelEntry === undefined
            ? null
            : {
                driver: modelEntry.driver,
                iconUrl: modelEntry.iconUrl,
                displayName: modelEntry.displayName,
                accentColor: modelEntry.accentColor,
              },
        fallbackName: thread.title.trim() || gt`Deleted Bot`,
        attentionCount,
        activeCount,
        canOpenWork: botId !== null && botModeEnabled,
        canReset,
        resetting,
        onOpenWork: openBotWork,
        onReset: handleReset,
      }}
    />
  );
}
