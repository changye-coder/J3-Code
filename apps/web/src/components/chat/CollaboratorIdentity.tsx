import {
  hasCollaboratorBotIdentity,
  type CollaboratorIdentity as CollaboratorIdentityModel,
} from "@t3tools/client-runtime/state/subagent-collaboration-view";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2RemoteTaskChild, OrchestrationV2TurnItemStatus } from "@t3tools/contracts/orchestrationV2";
import type { ServerProvider } from "@t3tools/contracts/server";
import { useGT } from "gt-react";
import { BotIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";

import { BotAvatar } from "../BotAvatar";
import { botAvatarProviderFromServerProvider } from "../botDisplay";
import { Badge } from "../ui/badge";
import { EnvironmentSubagentAvatar } from "./V2LifecycleRow";
import { resolveCollaboratorModelDisplay } from "./threadSubagentsPanel.logic";

const STATUS_DOT_COLOR: Partial<Record<OrchestrationV2TurnItemStatus, string>> = {
  pending: "bg-info",
  running: "bg-info",
  waiting: "bg-info",
  completed: "bg-success",
  failed: "bg-destructive",
};

const STATUS_DOT_TONE: Partial<
  Record<OrchestrationV2TurnItemStatus, "info" | "success" | "destructive">
> = {
  pending: "info",
  running: "info",
  waiting: "info",
  completed: "success",
  failed: "destructive",
};

export function CollaboratorAvatar(props: {
  readonly identity: Pick<
    CollaboratorIdentityModel,
    | "kind"
    | "label"
    | "providerInstanceId"
    | "driverKind"
    | "avatarUrl"
    | "botId"
    | "avatarPresetId"
    | "badgeText"
    | "accentColor"
  >;
  readonly environmentId: EnvironmentId;
  readonly providers?: ReadonlyArray<ServerProvider> | undefined;
  readonly remote?: OrchestrationV2RemoteTaskChild | null | undefined;
  readonly status?: OrchestrationV2TurnItemStatus | undefined;
  readonly className?: string | undefined;
}) {
  const avatarUrl = props.identity.avatarUrl?.trim();
  const dotClass = props.status
    ? (STATUS_DOT_COLOR[props.status] ?? "bg-muted-foreground/50")
    : null;
  const hasBotIdentity =
    (props.identity.botId ?? null) !== null ||
    (props.identity.avatarPresetId ?? null) !== null ||
    (props.identity.badgeText ?? null) !== null ||
    (props.identity.accentColor ?? null) !== null ||
    (avatarUrl !== undefined && avatarUrl.length > 0);
  if (hasBotIdentity) {
    const provider =
      props.identity.providerInstanceId === null
        ? undefined
        : props.providers?.find((entry) => entry.instanceId === props.identity.providerInstanceId);
    const providerFallback =
      provider !== undefined
        ? botAvatarProviderFromServerProvider(provider)
        : props.identity.driverKind !== null
          ? {
              driverKind: props.identity.driverKind,
              displayName: props.identity.label,
            }
          : null;
    return (
      <BotAvatar
        environmentId={props.remote?.environmentId ?? props.environmentId}
        presetId={props.identity.avatarPresetId ?? null}
        customAvatarUrl={avatarUrl ?? null}
        badgeText={props.identity.badgeText ?? null}
        accentColor={props.identity.accentColor ?? null}
        provider={providerFallback}
        size="md"
        statusDot={props.status ? (STATUS_DOT_TONE[props.status] ?? null) : null}
        className={props.className}
      />
    );
  }

  if (props.identity.providerInstanceId !== null) {
    return (
      <EnvironmentSubagentAvatar
        environmentId={props.environmentId}
        providerInstanceId={props.identity.providerInstanceId}
        driver={props.identity.driverKind ?? undefined}
        remote={props.remote ?? undefined}
        status={props.status}
      />
    );
  }

  return (
    <span
      aria-hidden
      className={cn(
        "relative inline-flex size-6 shrink-0 items-center justify-center rounded-full border border-border/70 bg-muted text-muted-foreground",
        props.className,
      )}
    >
      <BotIcon className="size-3.5" />
      {dotClass ? (
        <span
          className={cn(
            "absolute -right-px -bottom-px size-2 rounded-full ring-2 ring-background",
            dotClass,
          )}
        />
      ) : null}
    </span>
  );
}

export function CollaboratorIdentity(props: {
  readonly identity: CollaboratorIdentityModel;
  readonly environmentId: EnvironmentId;
  readonly providers?: ReadonlyArray<ServerProvider> | undefined;
  readonly remote?: OrchestrationV2RemoteTaskChild | null | undefined;
  readonly status?: OrchestrationV2TurnItemStatus | undefined;
  readonly showRole?: boolean | undefined;
  readonly showModel?: boolean | undefined;
  readonly showEffort?: boolean | undefined;
  readonly compact?: boolean | undefined;
  readonly titleBadge?: ReactNode;
  readonly trailing?: ReactNode;
  readonly className?: string | undefined;
}) {
  const gt = useGT();
  const displayLabel =
    props.identity.kind === "coordinator" && !hasCollaboratorBotIdentity(props.identity)
      ? gt`Coordinator`
      : props.identity.label;
  const roleLabel =
    props.showRole &&
    props.identity.role.trim().length > 0 &&
    props.identity.role !== "subagent" &&
    props.identity.role !== "coordinator" &&
    props.identity.role.toLowerCase() !== props.identity.label.trim().toLowerCase()
      ? props.identity.role
      : null;
  const { modelLabel, effort } = resolveCollaboratorModelDisplay(props.identity, props.providers);
  const visibleEffort = props.showEffort === false ? null : effort;
  const showModelBadge =
    props.showModel !== false && (modelLabel !== null || visibleEffort !== null);
  const modelBadgeText =
    modelLabel !== null && visibleEffort !== null
      ? `${modelLabel} · ${visibleEffort}`
      : (modelLabel ?? visibleEffort);

  return (
    <div className={cn("flex min-w-0 items-center gap-2", props.className)}>
      <CollaboratorAvatar
        identity={props.identity}
        environmentId={props.environmentId}
        providers={props.providers}
        remote={props.remote}
        status={props.status}
      />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className={cn(
              "min-w-0 truncate font-medium text-foreground",
              props.compact ? "text-xs" : "text-sm",
            )}
          >
            {displayLabel}
          </span>
          {props.titleBadge}
          {props.trailing}
        </div>
        {roleLabel !== null || (showModelBadge && modelBadgeText !== null) ? (
          <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-1 text-2xs text-muted-foreground">
            {roleLabel !== null ? <span className="truncate">{roleLabel}</span> : null}
            {showModelBadge && modelBadgeText !== null ? (
              <Badge variant="secondary" size="sm">
                <span className="max-w-36 truncate">{modelBadgeText}</span>
              </Badge>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
