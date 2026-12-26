import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { CollaborationBotProfile } from "@t3tools/contracts/bot";
import { T, useGT } from "gt-react";
import { PanelRightIcon, RotateCcwIcon } from "lucide-react";

import { BotAvatar } from "../BotAvatar";
import type { BotAvatarProviderFallback } from "../botDisplay";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { MiddleTruncate } from "../ui/middle-truncate";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";

export interface ChatHeaderBotHomeProps {
  readonly bot: CollaborationBotProfile | null;
  readonly badgeText: string | null;
  readonly model: string | null;
  readonly provider: BotAvatarProviderFallback | null;
  readonly fallbackName: string;
  readonly canReset: boolean;
  readonly resetting: boolean;
  readonly onReset: () => void;
  readonly botWorkOpen: boolean;
  readonly botWorkAttentionCount: number;
  readonly botWorkActiveCount: number;
  readonly onToggleBotWork: () => void;
}

export function ChatHeaderBotHomeBreadcrumb(props: {
  readonly environmentId: EnvironmentId;
  readonly botHome: ChatHeaderBotHomeProps;
}) {
  const { environmentId, botHome } = props;
  return (
    <>
      <WorkspaceBreadcrumbItem className="shrink">
        <span
          data-testid="chat-header-bot-home"
          className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-foreground"
        >
          <BotAvatar
            environmentId={environmentId}
            avatar={botHome.bot?.avatar ?? null}
            badgeText={botHome.badgeText ?? botHome.bot?.avatar.badgeText ?? null}
            model={botHome.model}
            driverKind={botHome.provider?.driverKind ?? null}
            provider={botHome.provider}
            size="sm"
          />
          <MiddleTruncate
            data-slot="workspace-breadcrumb-text"
            value={botHome.bot?.name ?? botHome.fallbackName}
            showTitle={false}
            variant="cap-aligned"
          />
          <Badge
            variant="outline"
            size="sm"
            className="hidden shrink-0 @[460px]/chat-header:inline-flex"
          >
            <T>Bot Home Chat</T>
          </Badge>
          {botHome.bot === null ? (
            <Badge variant="warning" size="sm">
              <T>Deleted</T>
            </Badge>
          ) : !botHome.bot.enabled ? (
            <Badge variant="outline" size="sm">
              <T>Disabled</T>
            </Badge>
          ) : null}
        </span>
      </WorkspaceBreadcrumbItem>
      <WorkspaceBreadcrumbSeparator>
        <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
      </WorkspaceBreadcrumbSeparator>
    </>
  );
}

export function ChatHeaderBotHomeActions(props: { readonly botHome: ChatHeaderBotHomeProps }) {
  const gt = useGT();
  const { botHome } = props;
  return (
    <div className="flex shrink-0 items-center gap-1">
      <SharedTooltipTrigger
        render={
          <Button
            variant="ghost-muted"
            size="xs"
            data-testid="chat-header-bot-reset"
            disabled={!botHome.canReset || botHome.resetting}
            onClick={botHome.onReset}
          />
        }
        label={gt`Clear conversation history and keep memory`}
      >
        <RotateCcwIcon aria-hidden />
        <span className="sr-only @[620px]/chat-header:not-sr-only">
          <T>Reset conversation</T>
        </span>
      </SharedTooltipTrigger>
      <SharedTooltipTrigger
        render={
          <Button
            variant={botHome.botWorkOpen ? "secondary" : "ghost-muted"}
            size="xs"
            data-testid="chat-header-bot-work-toggle"
            aria-pressed={botHome.botWorkOpen}
            onClick={botHome.onToggleBotWork}
          />
        }
        label={gt`Bot Work`}
      >
        <PanelRightIcon aria-hidden />
        <span className="sr-only @[520px]/chat-header:not-sr-only">
          <T>Bot Work</T>
        </span>
        {botHome.botWorkAttentionCount > 0 ? (
          <span
            data-testid="chat-header-bot-work-attention"
            className="size-1.5 shrink-0 rounded-full bg-warning"
            aria-label={gt`Needs attention`}
          />
        ) : null}
        {botHome.botWorkActiveCount > 0 ? (
          <span
            data-testid="chat-header-bot-work-count"
            className="shrink-0 text-2xs font-medium tabular-nums"
          >
            {botHome.botWorkActiveCount}
          </span>
        ) : null}
      </SharedTooltipTrigger>
    </div>
  );
}
