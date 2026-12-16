import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { SideThreadOpenIntent } from "@t3tools/client-runtime/side-thread";
import type {
  CollaborationMember,
  CollaborationOverview,
} from "@t3tools/client-runtime/state/subagent-collaboration-view";
import type { partitionThreadSubagentsOverview } from "@t3tools/client-runtime/state/subagent-archive";
import {
  formatSubagentDisplayTitle,
  subagentCardDetail,
} from "@t3tools/client-runtime/state/subagent-display";
import {
  isTerminalSubagentStatus,
  workflowMemberModelSelection,
  type RuntimeSubagent,
} from "@t3tools/client-runtime/state/subagentRuntime";
import type { ThreadSubagentOverviewRow } from "@t3tools/client-runtime/state/thread-subagents";
import { subagentRequest, type threadFamilyRead } from "@t3tools/client-runtime/state/threads";
import type {
  CollaborationModelProfiles,
  OrchestrationProjectShell,
  OrchestrationV2ThreadShell,
  ProviderInstanceId,
  ScopedThreadRef,
  ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import { deriveSubagentElapsedMs } from "@t3tools/shared/orchestrationTiming";
import { deriveCompactQuotaItems, type CompactQuotaItem } from "@t3tools/shared/quotaSummary";
import * as DateTime from "effect/DateTime";
import { part, plural, T, useGT, useMessages, Var } from "gt-react";
import {
  AlertTriangleIcon,
  ArchiveIcon,
  ArrowUpRightIcon,
  ChevronDownIcon,
  GitBranchIcon,
  GitForkIcon,
  RotateCcwIcon,
  SquareIcon,
} from "lucide-react";
import { Fragment, useState, type ReactNode } from "react";

import { RelativeTime } from "~/components/RelativeTime";
import { useNowAfter } from "~/hooks/useDeadline";
import { useSideThreadTrigger } from "~/hooks/useSideThreadTrigger";
import { cn } from "~/lib/utils";
import { useQuietThreadShell } from "~/state/entities";
import { useEnvironment } from "~/state/environments";
import { useLinkedThreadOpener } from "~/state/linkedThreadView";
import { orchestrationEnvironment } from "~/state/orchestration";
import { useEnvironmentQuery } from "~/state/query";

import { ThreadHoverCardPopup } from "../ThreadHoverCard";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { MiddleTruncate } from "../ui/middle-truncate";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { AgentElapsed } from "./AgentElapsed";
import { CollaboratorIdentity } from "./CollaboratorIdentity";
import { SubagentTooltipContent } from "./SubagentTooltipContent";
import { phaseElapsed } from "./ThreadLineageWorkflowRow";
import { threadRelationshipStatusLabel } from "./ThreadRelationshipIcon";
import { EnvironmentSubagentAvatar } from "./V2LifecycleRow";
import {
  deriveParticipatingQuotaInputs,
  nextCompactQuotaRefreshMs,
  resolvePanelSubagentStopTarget,
  type PanelSubagentStopTarget,
} from "./threadSubagentsPanel.logic";

const HOVER_HIDE_CLASS =
  "transition-opacity group-hover/subagent-row:opacity-0 group-has-[:focus-visible]/subagent-row:opacity-0 pointer-coarse:opacity-0 [@media(hover:none)]:opacity-0";

const QUOTA_BAR_CLASS: Record<CompactQuotaItem["status"], string> = {
  healthy: "bg-success",
  busy: "bg-info",
  low: "bg-warning",
  exhausted: "bg-destructive",
  payg: "bg-muted-foreground/40",
  unknown: "bg-muted-foreground/40",
};

const QUOTA_TEXT_CLASS: Record<CompactQuotaItem["status"], string> = {
  healthy: "text-success-foreground",
  busy: "text-info-foreground",
  low: "text-warning-foreground",
  exhausted: "text-destructive-foreground",
  payg: "text-muted-foreground",
  unknown: "text-muted-foreground",
};

function formatCompactPreview(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/^Requested model [^;\n]+;\s*the provider reported running [^.\n]+\.\s*/i, "")
    .replace(/\[([^\]]+)\]\([^)\s]*(?:\)|$)/g, "$1")
    .replace(/[*`#]+/g, "")
    .trim();
  return subagentCardDetail(cleaned.length > 0 ? cleaned : raw);
}

function RowActionButton(props: {
  readonly label: string;
  readonly tooltip?: ReactNode;
  readonly disabled?: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <Button
          data-subagent-action=""
          variant="ghost"
          size="icon-micro"
          aria-label={props.label}
          disabled={props.disabled}
          onClick={(event) => {
            event.stopPropagation();
            props.onClick();
          }}
          className="relative"
        >
          {props.children}
        </Button>
      }
      label={props.tooltip ?? props.label}
    />
  );
}

function useCompactQuotaNowMs(
  providers: ReadonlyArray<ServerProvider> | undefined,
  participatingInstanceIds: ReadonlySet<ProviderInstanceId>,
  baselineNowMs: number,
): number {
  const [anchorNowMs, setAnchorNowMs] = useState(baselineNowMs);
  const nextDeadlineMs = nextCompactQuotaRefreshMs({
    providers,
    participatingInstanceIds,
    nowMs: anchorNowMs,
  });
  const nowMs = useNowAfter(nextDeadlineMs);
  if (nextDeadlineMs !== null && nowMs >= nextDeadlineMs) {
    setAnchorNowMs(nowMs);
  }
  return nowMs;
}

function CompactQuotaStrip(props: { readonly items: ReadonlyArray<CompactQuotaItem> }) {
  const gt = useGT();
  if (props.items.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5 border-t border-border/50 pt-2">
      <div className="text-3xs font-medium tracking-wide text-muted-foreground uppercase">
        <T>Quota</T>
      </div>
      <div className="grid grid-cols-1 gap-1.5">
        {props.items.map((item) => {
          const remaining = item.remainingPercent;
          const barPercent = remaining ?? 0;
          const ariaSummary =
            item.status === "payg"
              ? gt`${{ name: item.displayName }}: Pay-as-you-go`
              : remaining !== null
                ? item.resetsIn !== null
                  ? gt`${{ name: item.displayName }}: ${{ remaining }}% remaining, resets in ${{ resetsIn: item.resetsIn }}`
                  : gt`${{ name: item.displayName }}: ${{ remaining }}% remaining`
                : item.displayName;
          return (
            <Tooltip key={item.providerInstanceId}>
              <TooltipTrigger
                delay={250}
                render={
                  <div
                    tabIndex={0}
                    aria-label={ariaSummary}
                    className="flex min-w-0 items-center gap-2 rounded-sm text-2xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
                  />
                }
              >
                <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                  {item.displayName}
                </span>
                {item.status === "payg" ? (
                  <Badge variant="outline" size="sm">
                    <T>PAYG</T>
                  </Badge>
                ) : (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <div aria-hidden className="h-1.5 w-14 overflow-hidden rounded-full bg-muted">
                      <div
                        className={cn(
                          "h-full rounded-full transition-[width]",
                          QUOTA_BAR_CLASS[item.status],
                        )}
                        style={{ width: `${Math.min(100, Math.max(0, barPercent))}%` }}
                      />
                    </div>
                    <span
                      className={cn(
                        "shrink-0 font-medium tabular-nums",
                        QUOTA_TEXT_CLASS[item.status],
                      )}
                    >
                      {remaining !== null ? gt`${{ percent: remaining }}%` : "-"}
                    </span>
                    {item.resetsIn !== null ? (
                      <span className="shrink-0 text-muted-foreground tabular-nums">
                        · {item.resetsIn}
                      </span>
                    ) : null}
                    {item.stale ? (
                      <span aria-hidden className="shrink-0 text-muted-foreground">
                        *
                      </span>
                    ) : null}
                  </div>
                )}
              </TooltipTrigger>
              <TooltipPopup side="left">
                <span className="block font-medium">{item.displayName}</span>
                {item.status === "payg" ? (
                  <span className="block text-muted-foreground">
                    <T>Pay-as-you-go</T>
                  </span>
                ) : (
                  <>
                    {remaining !== null && item.usedPercent !== null ? (
                      <span className="block text-muted-foreground">
                        {gt`${{ remaining }}% remaining · ${{ used: item.usedPercent }}% used`}
                      </span>
                    ) : null}
                    {item.resetsIn !== null ? (
                      <span className="block text-muted-foreground">
                        {gt`Resets in ${{ resetsIn: item.resetsIn }}`}
                      </span>
                    ) : null}
                    {item.stale ? (
                      <span className="block text-muted-foreground">
                        <T>Quota data may be stale</T>
                      </span>
                    ) : null}
                  </>
                )}
              </TooltipPopup>
            </Tooltip>
          );
        })}
      </div>
    </div>
  );
}

function OverviewBriefCard(props: {
  readonly overview: CollaborationOverview;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly modelProfiles: CollaborationModelProfiles | undefined;
  readonly nowMs: number;
}) {
  const gt = useGT();
  const { counts } = props.overview;
  const quotaInputs = deriveParticipatingQuotaInputs(props.overview);
  const quotaNowMs = useCompactQuotaNowMs(
    props.providers,
    quotaInputs.participatingInstanceIds,
    props.nowMs,
  );
  const quotaItems = deriveCompactQuotaItems({
    providers: props.providers ?? [],
    participatingInstanceIds: quotaInputs.participatingInstanceIds,
    participatingModelSlugs: quotaInputs.participatingModelSlugs,
    modelProfiles: props.modelProfiles,
    nowMs: quotaNowMs,
  });

  return (
    <section
      data-slot="subagents-overview-card"
      aria-label={gt`Collaboration summary`}
      className="flex flex-col gap-2 rounded-lg border border-border/70 bg-card/60 p-2.5"
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-3xs font-medium tracking-wide text-muted-foreground uppercase">
          <T>Goal</T>
        </span>
        {props.overview.goal !== null ? (
          <SharedTooltipTrigger
            render={
              <p className="line-clamp-2 text-xs font-medium leading-snug text-foreground">
                {props.overview.goal}
              </p>
            }
            label={props.overview.goal}
          />
        ) : (
          <p className="line-clamp-2 text-xs font-medium leading-snug text-foreground">
            <span className="font-normal text-muted-foreground">
              <T>No goal recorded yet</T>
            </span>
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1">
        {counts.working > 0 ? (
          <Badge variant="info" size="sm">
            {gt`${{ count: counts.working }} working`}
          </Badge>
        ) : null}
        {counts.needsAttention > 0 ? (
          <Badge variant="warning" size="sm">
            {gt`${{ count: counts.needsAttention }} needs attention`}
          </Badge>
        ) : null}
        {counts.idle > 0 ? (
          <Badge variant="outline" size="sm">
            {gt`${{ count: counts.idle }} idle`}
          </Badge>
        ) : null}
        {counts.completed > 0 ? (
          <Badge variant="success" size="sm">
            {gt`${{ count: counts.completed }} completed`}
          </Badge>
        ) : null}
        {counts.failed > 0 ? (
          <Badge variant="error" size="sm">
            {gt`${{ count: counts.failed }} failed`}
          </Badge>
        ) : null}
      </div>

      <CompactQuotaStrip items={quotaItems} />
    </section>
  );
}

function CoordinatorCard(props: {
  readonly overview: CollaborationOverview;
  readonly environmentId: ScopedThreadRef["environmentId"];
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
}) {
  const m = useMessages();
  const { coordinator } = props.overview;
  const provider =
    coordinator.identity.providerInstanceId !== null
      ? props.providers?.find(
          (entry) => entry.instanceId === coordinator.identity.providerInstanceId,
        )
      : undefined;
  const providerLabel = provider?.displayName?.trim() || null;

  return (
    <div
      data-slot="subagents-member-card"
      data-coordinator="true"
      className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/30 px-2.5 py-2"
    >
      <CollaboratorIdentity
        identity={coordinator.identity}
        environmentId={props.environmentId}
        providers={props.providers}
        status={coordinator.status}
        compact
        titleBadge={
          providerLabel ? (
            <span className="truncate text-2xs text-muted-foreground">· {providerLabel}</span>
          ) : null
        }
        className="min-w-0 flex-1"
      />
      <Badge variant={coordinator.isActive ? "info" : "outline"} size="sm">
        {threadRelationshipStatusLabel(coordinator.status, m)}
      </Badge>
    </div>
  );
}

function MemberStatusTrailing(props: {
  readonly member: CollaborationMember;
  readonly attentionOverride?: CollaborationMember["attention"] | undefined;
  readonly timing: {
    readonly status: CollaborationMember["status"];
    readonly startedAt: string | null;
    readonly completedAt: string | null;
  };
}) {
  const gt = useGT();
  const m = useMessages();
  const { member } = props;
  const failed = member.status === "failed";
  const hasElapsed = deriveSubagentElapsedMs(props.timing, 0) !== null;
  const effectiveAttention =
    props.attentionOverride !== undefined ? props.attentionOverride : member.attention;
  const attentionLabel =
    effectiveAttention === "approval"
      ? gt`Needs approval`
      : effectiveAttention === "user_input"
        ? gt`Needs input`
        : null;
  const showLabel = member.isActive || failed || attentionLabel !== null || !hasElapsed;

  return (
    <span
      className={cn(
        "flex items-center gap-1 text-2xs tabular-nums",
        attentionLabel !== null
          ? "text-warning-foreground"
          : member.isActive
            ? "text-info"
            : failed
              ? "text-destructive"
              : "text-muted-foreground",
      )}
    >
      {showLabel ? (
        <span className={attentionLabel !== null ? "font-medium" : undefined}>
          {attentionLabel ?? threadRelationshipStatusLabel(member.status, m)}
        </span>
      ) : null}
      {hasElapsed ? (
        <>
          {showLabel ? <span aria-hidden>·</span> : null}
          <span className="text-muted-foreground">
            <AgentElapsed agent={props.timing} compact />
          </span>
        </>
      ) : null}
    </span>
  );
}

export interface OverviewTabContextValue {
  readonly threadRef: ScopedThreadRef;
  readonly currentThread: Pick<
    OrchestrationV2ThreadShell,
    "projectId" | "worktreePath" | "branch"
  > | null;
  readonly currentProject: OrchestrationProjectShell | undefined;
  readonly projects: ReadonlyArray<OrchestrationProjectShell>;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly providersByEnvironment: ReadonlyMap<string, ReadonlyArray<ServerProvider>>;
  readonly openSurfaceIds: ReadonlySet<string>;
  readonly workflowMemberDescendants: ReadonlyMap<
    ThreadId,
    ReadonlyArray<ThreadSubagentOverviewRow>
  >;
  readonly allWorkflowMemberDescendants: ReadonlyMap<
    ThreadId,
    ReadonlyArray<ThreadSubagentOverviewRow>
  >;
  readonly archivableRowKeys: ReadonlySet<string>;
  readonly archivedRootKeys: ReadonlySet<string>;
  readonly stoppingId: string | null;
  readonly canOperate: boolean;
  readonly canOperateWorkflow: boolean;
  readonly openSideThread: (threadId: ThreadId, intent: SideThreadOpenIntent) => void;
  readonly openInMain: (threadId: ThreadId) => void;
  readonly stopTarget: (stopKey: string, target: PanelSubagentStopTarget) => void;
  readonly archiveRow: (rowKey: string) => void;
  readonly restoreRow: (rowKey: string) => void;
}

function RemoteMemberCard(props: {
  readonly member: CollaborationMember;
  readonly row: ThreadSubagentOverviewRow | undefined;
  readonly archived?: boolean | undefined;
  readonly ctx: OverviewTabContextValue;
}) {
  const gt = useGT();
  const trigger = useSideThreadTrigger();
  const { member, row, ctx } = props;
  const remoteChild = member.remoteChild!;
  const childRef = scopeThreadRef(remoteChild.environmentId, remoteChild.threadId);
  const childShell = useQuietThreadShell(childRef);
  const connected = useEnvironment(remoteChild.environmentId)?.connection.phase === "connected";
  const titles = useEnvironmentQuery(
    connected && childShell === null
      ? orchestrationEnvironment.threadTitles({
          environmentId: childRef.environmentId,
          input: { threadIds: [childRef.threadId] },
        })
      : null,
  );
  const remoteTitle =
    childShell?.title?.trim() || titles.data?.[childRef.threadId]?.trim() || member.identity.label;
  const opener = useLinkedThreadOpener(ctx.threadRef, remoteChild, remoteTitle);
  const remoteProviders = ctx.providersByEnvironment.get(remoteChild.environmentId);
  const preview = formatCompactPreview(member.latest.error ?? member.latest.preview);
  const timing = {
    status: member.status,
    startedAt: member.latest.startedAt,
    completedAt: member.latest.completedAt,
  };
  const canArchive = !props.archived && ctx.archivableRowKeys.has(member.key);
  const canRestore = props.archived === true && ctx.archivedRootKeys.has(member.key);
  const triggerProps = opener ? trigger(opener.open, { panel: opener.mode === "linked" }) : null;
  const hasActions = canArchive || canRestore;

  return (
    <li className="list-none">
      <div
        data-slot="subagents-member-card"
        data-subagent-panel-row={member.key}
        className={cn(
          "group/subagent-row relative flex flex-col gap-1 rounded-lg border px-2.5 py-2 transition-colors hover:bg-accent/50",
          member.needsAttention
            ? "border-warning/40 bg-warning-surface"
            : "border-border/60 bg-card/50",
          props.archived && "opacity-75 hover:opacity-100",
        )}
      >
        <div className="flex min-w-0 items-start gap-2">
          <Tooltip>
            <TooltipTrigger
              delay={300}
              render={
                triggerProps ? (
                  <button
                    type="button"
                    {...triggerProps}
                    className="flex min-w-0 flex-1 cursor-pointer flex-col gap-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
                  />
                ) : (
                  <div className="flex min-w-0 flex-1 flex-col gap-1 text-left" />
                )
              }
            >
              <div className="flex min-w-0 items-start gap-2">
                <CollaboratorIdentity
                  identity={{ ...member.identity, label: remoteTitle }}
                  environmentId={ctx.threadRef.environmentId}
                  providers={remoteProviders}
                  remote={remoteChild}
                  status={member.status}
                  compact
                  titleBadge={
                    <span className="shrink-0 text-2xs text-muted-foreground">
                      <T>
                        on <Var>{remoteChild.label}</Var>
                      </T>
                    </span>
                  }
                  className="min-w-0 flex-1"
                />
                <div className={cn("shrink-0 pt-0.5", hasActions && HOVER_HIDE_CLASS)}>
                  <MemberStatusTrailing member={member} timing={timing} />
                </div>
              </div>
              {preview || (!member.isActive && member.latest.updatedAt) ? (
                <div className="flex min-w-0 items-center gap-1.5 pl-8 text-2xs text-muted-foreground">
                  {preview ? (
                    <span
                      className={cn(
                        "min-w-0 flex-1 truncate",
                        member.status === "failed"
                          ? "text-destructive/90"
                          : "text-muted-foreground/90",
                      )}
                    >
                      {preview}
                    </span>
                  ) : (
                    <span className="flex-1" />
                  )}
                  {!member.isActive && member.latest.updatedAt ? (
                    <span
                      className={cn(
                        "shrink-0 whitespace-nowrap tabular-nums",
                        hasActions && HOVER_HIDE_CLASS,
                      )}
                    >
                      <RelativeTime timestamp={member.latest.updatedAt} />
                    </span>
                  ) : null}
                </div>
              ) : null}
            </TooltipTrigger>
            <TooltipPopup side="left">
              <span className="block font-medium">{remoteTitle}</span>
              <span className="block text-muted-foreground">
                {opener?.mode === "linked"
                  ? gt`Read the thread on ${{ label: remoteChild.label }}`
                  : gt`Open on ${{ label: remoteChild.label }}`}
              </span>
            </TooltipPopup>
          </Tooltip>
        </div>
        {hasActions ? (
          <span
            className={cn(
              "absolute top-2 right-1.5 flex items-center gap-0.5 rounded-md bg-background/90 p-0.5 shadow-xs",
              "pointer-events-none opacity-0 group-hover/subagent-row:pointer-events-auto group-hover/subagent-row:opacity-100",
              "group-has-[:focus-visible]/subagent-row:pointer-events-auto group-has-[:focus-visible]/subagent-row:opacity-100",
              "pointer-coarse:pointer-events-auto pointer-coarse:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100",
            )}
          >
            {canArchive ? (
              <RowActionButton
                label={gt`Archive subagent ${{ threadTitle: remoteTitle }}`}
                tooltip={<T>Archive subagent</T>}
                onClick={() => ctx.archiveRow(row?.key ?? member.key)}
              >
                <ArchiveIcon aria-hidden className="size-3.5" />
              </RowActionButton>
            ) : null}
            {canRestore ? (
              <RowActionButton
                label={gt`Restore subagent ${{ threadTitle: remoteTitle }}`}
                tooltip={<T>Restore subagent</T>}
                onClick={() => ctx.restoreRow(row?.key ?? member.key)}
              >
                <RotateCcwIcon aria-hidden className="size-3.5" />
              </RowActionButton>
            ) : null}
          </span>
        ) : null}
      </div>
    </li>
  );
}

function WorkflowDescendantRow(props: {
  readonly row: ThreadSubagentOverviewRow;
  readonly depthOverride: number;
  readonly archived?: boolean | undefined;
  readonly ctx: OverviewTabContextValue;
}) {
  const gt = useGT();
  const m = useMessages();
  const trigger = useSideThreadTrigger();
  const { row, ctx } = props;
  const childThreadId = row.childThreadId;
  const subagent = row.subagent ?? row.rawSubagent ?? null;
  const childShell = row.childShell ?? null;
  const localAttention = childShell !== null ? subagentRequest(childShell) : null;
  const title = formatSubagentDisplayTitle(
    childShell?.title?.trim() || subagent?.title?.trim() || gt`Subagent`,
  );
  const childSelection =
    subagent?.origin === "app_owned" ? childShell?.modelSelection : subagent?.modelSelection;
  const providerInstanceId =
    childSelection?.instanceId ?? subagent?.providerInstanceId ?? childShell?.providerInstanceId;
  const provider = ctx.providers?.find((entry) => entry.instanceId === providerInstanceId);
  const driver = provider?.driver ?? subagent?.driver;
  const timing = {
    status: row.status,
    startedAt: row.startedAt ? DateTime.formatIso(row.startedAt) : null,
    completedAt: row.completedAt ? DateTime.formatIso(row.completedAt) : null,
  };
  const hasElapsed = deriveSubagentElapsedMs(timing, 0) !== null;
  const stopTarget = resolvePanelSubagentStopTarget({
    subagent,
    childThreadId,
    childThread: childShell,
    active: row.active,
    canOperate: ctx.canOperate,
    canOperateWorkflow: ctx.canOperateWorkflow,
  });
  const stopKey =
    stopTarget?.kind === "workflow"
      ? stopTarget.input.subagentId
      : (childThreadId ?? subagent?.id ?? row.key);
  const canArchive = !props.archived && stopTarget === null && ctx.archivableRowKeys.has(row.key);
  const canRestore = props.archived === true && ctx.archivedRootKeys.has(row.key);
  const hasActions = stopTarget !== null || canArchive || canRestore || childThreadId !== null;
  const isOpenInPanel = childThreadId !== null && ctx.openSurfaceIds.has(`thread:${childThreadId}`);
  const openTrigger =
    childThreadId !== null ? trigger((intent) => ctx.openSideThread(childThreadId, intent)) : null;

  return (
    <li
      className="list-none"
      style={{ paddingLeft: `${Math.min(props.depthOverride, 3) * 0.75}rem` }}
    >
      <div
        data-subagent-panel-row={childThreadId ?? row.key}
        className={cn(
          "group/subagent-row relative flex items-center gap-2 rounded-md px-2 py-1 hover:bg-accent/50",
          localAttention !== null && "border border-warning/40 bg-warning-surface",
          props.archived && "opacity-75 hover:opacity-100",
        )}
      >
        <Tooltip>
          <TooltipTrigger
            delay={300}
            render={
              openTrigger ? (
                <button
                  type="button"
                  {...openTrigger}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
                />
              ) : (
                <div className="flex min-w-0 flex-1 items-center gap-2 text-xs" />
              )
            }
          >
            {providerInstanceId ? (
              <EnvironmentSubagentAvatar
                environmentId={ctx.threadRef.environmentId}
                providerInstanceId={providerInstanceId}
                driver={driver}
                status={row.status}
              />
            ) : null}
            <span className="flex min-w-0 flex-1 items-center gap-1.5">
              <span className="min-w-0 truncate font-medium text-foreground">{title}</span>
              {isOpenInPanel ? (
                <span className="size-1.5 shrink-0 rounded-full bg-primary/70" />
              ) : null}
            </span>
            <span
              className={cn(
                "shrink-0 text-2xs tabular-nums",
                localAttention !== null
                  ? "font-medium text-warning-foreground"
                  : row.status === "failed"
                    ? "text-destructive"
                    : "text-muted-foreground",
                hasActions && HOVER_HIDE_CLASS,
              )}
            >
              {localAttention === "approval" ? (
                gt`Needs approval`
              ) : localAttention === "user_input" ? (
                gt`Needs input`
              ) : hasElapsed ? (
                <AgentElapsed agent={timing} compact />
              ) : (
                threadRelationshipStatusLabel(row.status, m)
              )}
            </span>
          </TooltipTrigger>
          <TooltipPopup side="left">
            <span className="block font-medium">{title}</span>
            <span className="block text-muted-foreground">
              {localAttention === "approval"
                ? gt`Needs approval`
                : localAttention === "user_input"
                  ? gt`Needs input`
                  : threadRelationshipStatusLabel(row.status, m)}
            </span>
          </TooltipPopup>
        </Tooltip>

        {hasActions ? (
          <span
            className={cn(
              "absolute top-1/2 right-1 flex -translate-y-1/2 items-center gap-0.5 rounded-md bg-background/90 p-0.5 shadow-xs",
              "pointer-events-none opacity-0 group-hover/subagent-row:pointer-events-auto group-hover/subagent-row:opacity-100",
              "group-has-[:focus-visible]/subagent-row:pointer-events-auto group-has-[:focus-visible]/subagent-row:opacity-100",
              "pointer-coarse:pointer-events-auto pointer-coarse:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100",
            )}
          >
            {stopTarget !== null ? (
              <RowActionButton
                label={
                  stopTarget.kind === "workflow"
                    ? gt`Stop entire workflow`
                    : gt`Stop subagent ${{ threadTitle: title }}`
                }
                tooltip={
                  stopTarget.kind === "workflow" ? (
                    <T>Stop entire workflow</T>
                  ) : (
                    <T>Stop subagent</T>
                  )
                }
                disabled={ctx.stoppingId !== null}
                onClick={() => ctx.stopTarget(stopKey, stopTarget)}
              >
                {ctx.stoppingId === stopKey ? (
                  <Spinner size="xs" />
                ) : (
                  <SquareIcon aria-hidden className="size-3 fill-current text-destructive" />
                )}
              </RowActionButton>
            ) : null}
            {canArchive ? (
              <RowActionButton
                label={gt`Archive subagent ${{ threadTitle: title }}`}
                tooltip={<T>Archive subagent</T>}
                onClick={() => ctx.archiveRow(row.key)}
              >
                <ArchiveIcon aria-hidden className="size-3.5" />
              </RowActionButton>
            ) : null}
            {canRestore ? (
              <RowActionButton
                label={gt`Restore subagent ${{ threadTitle: title }}`}
                tooltip={<T>Restore subagent</T>}
                onClick={() => ctx.restoreRow(row.key)}
              >
                <RotateCcwIcon aria-hidden className="size-3.5" />
              </RowActionButton>
            ) : null}
            {childThreadId !== null ? (
              <RowActionButton
                label={gt`Open in main view`}
                onClick={() => ctx.openInMain(childThreadId)}
              >
                <ArrowUpRightIcon aria-hidden className="size-3.5" />
              </RowActionButton>
            ) : null}
          </span>
        ) : null}
      </div>
    </li>
  );
}

function MemberCard(props: {
  readonly member: CollaborationMember;
  readonly row: ThreadSubagentOverviewRow | undefined;
  readonly archived?: boolean | undefined;
  readonly ctx: OverviewTabContextValue;
}) {
  const gt = useGT();
  const m = useMessages();
  const trigger = useSideThreadTrigger();
  const { member, row, ctx } = props;
  const workflowGroup = row?.workflowGroup ?? null;
  const [workflowExpanded, setWorkflowExpanded] = useState(
    workflowGroup !== null && row?.subtreeActive === true,
  );
  const [phaseOpen, setPhaseOpen] = useState<ReadonlyMap<number, boolean>>(() => new Map());

  if (member.remoteChild !== null) {
    return <RemoteMemberCard member={member} row={row} archived={props.archived} ctx={ctx} />;
  }

  const title = member.identity.kind === "coordinator" ? gt`Coordinator` : member.identity.label;
  const childThreadId = member.childThreadId;
  const subagent = row?.subagent ?? row?.rawSubagent ?? null;
  const childShell = row?.childShell ?? null;
  const localAttention =
    (childShell !== null ? subagentRequest(childShell) : null) ?? member.attention;
  const hasAttention = localAttention !== null;
  const providerInstanceId = member.identity.providerInstanceId;
  const provider =
    providerInstanceId !== null
      ? ctx.providers?.find((entry) => entry.instanceId === providerInstanceId)
      : undefined;
  const driver = provider?.driver ?? member.identity.driverKind ?? undefined;
  const childProject = ctx.projects.find((project) => project.id === childShell?.projectId);
  const branchLabel =
    member.branch && member.branch !== ctx.currentThread?.branch ? member.branch : null;
  const preview = formatCompactPreview(member.latest.error ?? member.latest.preview);
  const timing = {
    status: member.status,
    startedAt: member.latest.startedAt,
    completedAt: member.latest.completedAt,
  };
  const hasElapsed = deriveSubagentElapsedMs(timing, 0) !== null;
  const stopTarget = resolvePanelSubagentStopTarget({
    subagent,
    childThreadId,
    childThread: childShell,
    active: member.isActive,
    canOperate: ctx.canOperate,
    canOperateWorkflow: ctx.canOperateWorkflow,
  });
  const stopKey =
    stopTarget?.kind === "workflow"
      ? stopTarget.input.subagentId
      : (childThreadId ?? member.subagentId ?? member.key);
  const rowKey = row?.key ?? member.key;
  const canArchive = !props.archived && stopTarget === null && ctx.archivableRowKeys.has(rowKey);
  const canRestore = props.archived === true && ctx.archivedRootKeys.has(rowKey);
  const hasActions = stopTarget !== null || canArchive || canRestore || childThreadId !== null;
  const isOpenInPanel = childThreadId !== null && ctx.openSurfaceIds.has(`thread:${childThreadId}`);
  const triggerProps =
    childThreadId !== null ? trigger((intent) => ctx.openSideThread(childThreadId, intent)) : null;
  const descendantsByMember = props.archived
    ? ctx.allWorkflowMemberDescendants
    : ctx.workflowMemberDescendants;
  const phases = workflowGroup?.phases.filter((phase) => phase.members.length > 0) ?? [];

  const renderWorkflowMembers = (members: ReadonlyArray<RuntimeSubagent>) => (
    <ul className="m-0 flex list-none flex-col gap-0.5 pl-3 pt-1">
      {members.map((wfMember) => {
        const memberThreadId = wfMember.childThreadId as ThreadId | null;
        const memberFailed = wfMember.status === "failed";
        const detail = subagentCardDetail(
          isTerminalSubagentStatus(wfMember.status)
            ? (wfMember.error ?? wfMember.result ?? wfMember.progress)
            : wfMember.progress,
        );
        const descendants =
          memberThreadId !== null ? (descendantsByMember.get(memberThreadId) ?? []) : [];
        const wfTrigger =
          memberThreadId !== null
            ? trigger((intent) => ctx.openSideThread(memberThreadId, intent))
            : null;
        return (
          <Fragment key={wfMember.id}>
            <li className="list-none">
              <div className="flex items-start gap-2 rounded-md border-l border-border/70 px-2 py-1 hover:bg-accent/40">
                {providerInstanceId ? (
                  <EnvironmentSubagentAvatar
                    environmentId={ctx.threadRef.environmentId}
                    providerInstanceId={providerInstanceId}
                    driver={driver}
                    status={wfMember.status}
                  />
                ) : null}
                {wfTrigger ? (
                  <Tooltip>
                    <TooltipTrigger
                      delay={300}
                      render={
                        <button
                          type="button"
                          {...wfTrigger}
                          className="min-w-0 flex-1 cursor-pointer text-left outline-none"
                        />
                      }
                    >
                      <div className="flex min-w-0 items-center justify-between gap-2 text-xs">
                        <span className="min-w-0 truncate font-medium text-foreground">
                          {wfMember.title}
                        </span>
                        <span
                          className={cn(
                            "shrink-0 text-2xs tabular-nums",
                            memberFailed ? "text-destructive" : "text-muted-foreground",
                          )}
                        >
                          {wfMember.startedAt ? (
                            <AgentElapsed agent={wfMember} compact />
                          ) : (
                            threadRelationshipStatusLabel(wfMember.status, m)
                          )}
                        </span>
                      </div>
                      {detail ? (
                        <p
                          className={cn(
                            "truncate text-2xs",
                            memberFailed ? "text-destructive/90" : "text-muted-foreground",
                          )}
                        >
                          {detail}
                        </p>
                      ) : null}
                    </TooltipTrigger>
                    {providerInstanceId ? (
                      <ThreadHoverCardPopup side="left">
                        <SubagentTooltipContent
                          title={wfMember.title}
                          model={wfMember.model}
                          providerInstanceId={providerInstanceId}
                          origin="provider_native"
                          modelSelection={workflowMemberModelSelection(
                            wfMember,
                            providerInstanceId,
                          )}
                          provider={provider}
                          providers={ctx.providers}
                          driver={driver}
                          elapsed={<AgentElapsed agent={wfMember} />}
                          status={wfMember.status}
                          result={wfMember.result ?? wfMember.error}
                          progress={wfMember.progress}
                        />
                      </ThreadHoverCardPopup>
                    ) : null}
                  </Tooltip>
                ) : (
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center justify-between gap-2 text-xs">
                      <span className="min-w-0 truncate font-medium text-foreground">
                        {wfMember.title}
                      </span>
                      <span className="shrink-0 text-2xs text-muted-foreground">
                        {threadRelationshipStatusLabel(wfMember.status, m)}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </li>
            {descendants.map((descendant) => (
              <WorkflowDescendantRow
                key={descendant.key}
                row={descendant}
                depthOverride={1 + descendant.depth}
                archived={props.archived}
                ctx={ctx}
              />
            ))}
          </Fragment>
        );
      })}
    </ul>
  );

  const cardContent = (
    <>
      <div className="flex min-w-0 items-start gap-2">
        <CollaboratorIdentity
          identity={member.identity}
          environmentId={ctx.threadRef.environmentId}
          providers={ctx.providers}
          status={member.status}
          compact
          titleBadge={
            <>
              {isOpenInPanel ? (
                <span className="size-1.5 shrink-0 rounded-full bg-primary/70" />
              ) : null}
              {row && row.childCount > 0 ? (
                <span className="inline-flex shrink-0 items-center gap-0.5 text-2xs text-muted-foreground">
                  <GitForkIcon aria-hidden className="size-3" />
                  <span className="tabular-nums">{row.childCount}</span>
                </span>
              ) : null}
            </>
          }
          className="min-w-0 flex-1"
        />
        <div className={cn("shrink-0 pt-0.5", hasActions && HOVER_HIDE_CLASS)}>
          <MemberStatusTrailing
            member={member}
            attentionOverride={localAttention}
            timing={timing}
          />
        </div>
      </div>

      {branchLabel !== null || member.turnCount > 1 ? (
        <div className="flex min-w-0 flex-wrap items-center gap-1 pl-8">
          {branchLabel !== null ? (
            <Badge variant="outline" size="sm">
              <GitBranchIcon aria-hidden className="size-2.5 shrink-0" />
              <span className="max-w-28 font-mono">
                <MiddleTruncate value={branchLabel} showTitle={false} />
              </span>
            </Badge>
          ) : null}
          {member.turnCount > 1 ? (
            <Badge variant="secondary" size="sm">
              {gt`${plural(
                { count: member.turnCount },
                {
                  one: part`${{ count: member.turnCount }} turn`,
                  other: part`${{ count: member.turnCount }} turns`,
                },
              )}`}
            </Badge>
          ) : null}
        </div>
      ) : null}

      {preview || (!member.isActive && member.latest.updatedAt) ? (
        <div className="flex min-w-0 items-center gap-1.5 pl-8 text-2xs text-muted-foreground">
          {preview ? (
            <span
              className={cn(
                "min-w-0 flex-1 truncate",
                member.status === "failed" ? "text-destructive/90" : "text-muted-foreground/90",
              )}
            >
              {preview}
            </span>
          ) : (
            <span className="flex-1" />
          )}
          {!member.isActive && member.latest.updatedAt ? (
            <span
              className={cn(
                "shrink-0 whitespace-nowrap tabular-nums",
                hasActions && HOVER_HIDE_CLASS,
              )}
            >
              <RelativeTime timestamp={member.latest.updatedAt} />
            </span>
          ) : null}
        </div>
      ) : null}
    </>
  );

  return (
    <li className="list-none">
      <div
        data-slot="subagents-member-card"
        data-subagent-panel-row={childThreadId ?? member.key}
        className={cn(
          "group/subagent-row relative flex flex-col gap-1 rounded-lg border px-2.5 py-2 transition-colors hover:bg-accent/50",
          hasAttention
            ? "border-warning/40 bg-warning-surface"
            : isOpenInPanel
              ? "border-primary/40 bg-card/80"
              : "border-border/60 bg-card/50",
          props.archived && "opacity-75 hover:opacity-100",
        )}
      >
        <div className="flex min-w-0 items-start gap-1">
          <Tooltip>
            <TooltipTrigger
              delay={300}
              render={
                triggerProps ? (
                  <button
                    type="button"
                    {...triggerProps}
                    className="flex min-w-0 flex-1 cursor-pointer flex-col gap-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
                  />
                ) : (
                  <div className="flex min-w-0 flex-1 flex-col gap-1 text-left" />
                )
              }
            >
              {cardContent}
            </TooltipTrigger>
            {subagent && providerInstanceId ? (
              <ThreadHoverCardPopup side="left">
                <SubagentTooltipContent
                  title={title}
                  model={subagent.model ?? null}
                  providerInstanceId={providerInstanceId}
                  origin={subagent.origin}
                  modelSelection={
                    subagent.origin === "app_owned"
                      ? childShell?.modelSelection
                      : subagent.modelSelection
                  }
                  provider={provider}
                  providers={ctx.providers}
                  driver={driver}
                  elapsed={hasElapsed ? <AgentElapsed agent={timing} /> : null}
                  status={member.status}
                  result={subagent.result}
                  progress={subagent.progress}
                  parentThread={ctx.currentThread ?? undefined}
                  childThread={childShell ?? undefined}
                  parentProject={ctx.currentProject}
                  childProject={childProject}
                />
              </ThreadHoverCardPopup>
            ) : (
              <TooltipPopup side="left">
                <span className="block font-medium">{title}</span>
                <span className="block text-muted-foreground">
                  {localAttention === "approval"
                    ? gt`Needs approval`
                    : localAttention === "user_input"
                      ? gt`Needs input`
                      : threadRelationshipStatusLabel(member.status, m)}
                </span>
              </TooltipPopup>
            )}
          </Tooltip>

          {workflowGroup !== null ? (
            <Button
              variant="ghost"
              size="icon-micro"
              aria-expanded={workflowExpanded}
              aria-label={
                workflowExpanded ? gt`Collapse ${{ label: title }}` : gt`Expand ${{ label: title }}`
              }
              onClick={(event) => {
                event.stopPropagation();
                setWorkflowExpanded((value) => !value);
              }}
            >
              <ChevronDownIcon
                aria-hidden
                className={cn("size-3.5 transition-transform", workflowExpanded && "rotate-180")}
              />
            </Button>
          ) : null}
        </div>

        {hasActions ? (
          <span
            className={cn(
              "absolute top-2 flex items-center gap-0.5 rounded-md bg-background/90 p-0.5 shadow-xs",
              workflowGroup !== null ? "right-8" : "right-1.5",
              "pointer-events-none opacity-0 group-hover/subagent-row:pointer-events-auto group-hover/subagent-row:opacity-100",
              "group-has-[:focus-visible]/subagent-row:pointer-events-auto group-has-[:focus-visible]/subagent-row:opacity-100",
              "pointer-coarse:pointer-events-auto pointer-coarse:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100",
            )}
          >
            {stopTarget !== null ? (
              <RowActionButton
                label={
                  stopTarget.kind === "workflow"
                    ? gt`Stop entire workflow`
                    : gt`Stop subagent ${{ threadTitle: title }}`
                }
                tooltip={
                  stopTarget.kind === "workflow" ? (
                    <T>Stop entire workflow</T>
                  ) : (
                    <T>Stop subagent</T>
                  )
                }
                disabled={ctx.stoppingId !== null}
                onClick={() => ctx.stopTarget(stopKey, stopTarget)}
              >
                {ctx.stoppingId === stopKey ? (
                  <Spinner size="xs" />
                ) : (
                  <SquareIcon aria-hidden className="size-3 fill-current text-destructive" />
                )}
              </RowActionButton>
            ) : null}
            {canArchive ? (
              <RowActionButton
                label={gt`Archive subagent ${{ threadTitle: title }}`}
                tooltip={<T>Archive subagent</T>}
                onClick={() => ctx.archiveRow(rowKey)}
              >
                <ArchiveIcon aria-hidden className="size-3.5" />
              </RowActionButton>
            ) : null}
            {canRestore ? (
              <RowActionButton
                label={gt`Restore subagent ${{ threadTitle: title }}`}
                tooltip={<T>Restore subagent</T>}
                onClick={() => ctx.restoreRow(rowKey)}
              >
                <RotateCcwIcon aria-hidden className="size-3.5" />
              </RowActionButton>
            ) : null}
            {childThreadId !== null ? (
              <RowActionButton
                label={gt`Open in main view`}
                onClick={() => ctx.openInMain(childThreadId)}
              >
                <ArrowUpRightIcon aria-hidden className="size-3.5" />
              </RowActionButton>
            ) : null}
          </span>
        ) : null}

        {workflowGroup !== null && workflowExpanded && providerInstanceId ? (
          <div className="mt-1 flex flex-col border-t border-border/50 pt-1">
            {phases.map((phase) => {
              const isOpen = phaseOpen.get(phase.index) ?? phase.state === "running";
              return (
                <div key={phase.index} className="flex flex-col">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() =>
                      setPhaseOpen((current) => new Map(current).set(phase.index, !isOpen))
                    }
                    className="flex h-6 w-full cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-left text-2xs font-medium text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                  >
                    <ChevronDownIcon
                      aria-hidden
                      className={cn(
                        "size-3 shrink-0 transition-transform",
                        !isOpen && "-rotate-90",
                      )}
                    />
                    <span className="min-w-0 flex-1 truncate">{phase.title}</span>
                    <span className="shrink-0 tabular-nums">
                      {phase.settledCount}/{phase.members.length}
                    </span>
                    <span className="shrink-0 tabular-nums empty:hidden">
                      <AgentElapsed agent={phaseElapsed(phase)} compact />
                    </span>
                  </button>
                  {isOpen ? renderWorkflowMembers(phase.members) : null}
                </div>
              );
            })}
            {workflowGroup.unphasedMembers.length > 0
              ? renderWorkflowMembers(workflowGroup.unphasedMembers)
              : null}
          </div>
        ) : null}
      </div>
    </li>
  );
}

function MemberBucketSection(props: {
  readonly title: ReactNode;
  readonly members: ReadonlyArray<CollaborationMember>;
  readonly rowByKey: ReadonlyMap<string, ThreadSubagentOverviewRow>;
  readonly attention?: boolean | undefined;
  readonly ctx: OverviewTabContextValue;
}) {
  if (props.members.length === 0) return null;
  return (
    <section className="flex flex-col gap-1.5">
      <div
        className={cn(
          "flex items-center justify-between px-1 text-2xs font-medium",
          props.attention ? "text-warning-foreground" : "text-muted-foreground",
        )}
      >
        <span className="inline-flex items-center gap-1">
          {props.attention ? <AlertTriangleIcon aria-hidden className="size-3" /> : null}
          {props.title}
        </span>
        <span className="tabular-nums">{props.members.length}</span>
      </div>
      <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
        {props.members.map((member) => (
          <MemberCard
            key={member.key}
            member={member}
            row={props.rowByKey.get(member.key)}
            ctx={props.ctx}
          />
        ))}
      </ul>
    </section>
  );
}

export function SubagentsOverviewTab(props: {
  readonly overview: CollaborationOverview;
  readonly rowByKey: ReadonlyMap<string, ThreadSubagentOverviewRow>;
  readonly partitioned: ReturnType<typeof partitionThreadSubagentsOverview>;
  readonly modelProfiles: CollaborationModelProfiles | undefined;
  readonly nowMs: number;
  readonly showArchived: boolean;
  readonly onShowArchived: () => void;
  readonly familyReadState: ReturnType<typeof threadFamilyRead>;
  readonly onRetryFamily: () => void;
  readonly ctx: OverviewTabContextValue;
}) {
  const gt = useGT();
  const { overview, partitioned, ctx } = props;
  const { buckets } = overview;
  const archivedMemberKeys = new Set(overview.archived.map((member) => member.key));
  const extraArchivedRows = partitioned.archivedRows.filter(
    (row) => !archivedMemberKeys.has(row.key),
  );

  return (
    <div className="flex flex-col gap-3 p-2">
      <OverviewBriefCard
        overview={overview}
        providers={ctx.providers}
        modelProfiles={props.modelProfiles}
        nowMs={props.nowMs}
      />

      <section className="flex flex-col gap-1.5">
        <div className="px-1 text-2xs font-medium text-muted-foreground">
          <T>Coordinator</T>
        </div>
        <CoordinatorCard
          overview={overview}
          environmentId={ctx.threadRef.environmentId}
          providers={ctx.providers}
        />
      </section>

      {overview.counts.total > 0 ? (
        <div className="flex flex-col gap-3">
          <MemberBucketSection
            title={<T>Needs attention</T>}
            members={buckets.needsAttention}
            rowByKey={props.rowByKey}
            attention
            ctx={ctx}
          />
          <MemberBucketSection
            title={<T>Working</T>}
            members={buckets.working}
            rowByKey={props.rowByKey}
            ctx={ctx}
          />
          <MemberBucketSection
            title={<T>Idle</T>}
            members={buckets.idle}
            rowByKey={props.rowByKey}
            ctx={ctx}
          />
          <MemberBucketSection
            title={<T>Settled</T>}
            members={buckets.settled}
            rowByKey={props.rowByKey}
            ctx={ctx}
          />
        </div>
      ) : partitioned.archivedCount > 0 && !props.showArchived ? (
        <div className="flex flex-col items-center justify-center gap-2 px-4 py-6 text-center">
          <ArchiveIcon aria-hidden className="size-5 text-muted-foreground/60" />
          <p className="text-xs text-muted-foreground">
            <T>All subagents are archived</T>
          </p>
          <Button size="xs" variant="outline" onClick={props.onShowArchived}>
            <T>Show archived</T>
          </Button>
        </div>
      ) : null}

      {partitioned.archivedCount > 0 && props.showArchived ? (
        <div
          className={cn(
            "flex flex-col gap-1.5",
            overview.counts.total > 0 && "border-t border-border/60 pt-2.5",
          )}
        >
          <div className="flex items-center justify-between px-1 text-2xs font-medium text-muted-foreground">
            <span>
              <T>Archived</T>
            </span>
            <span className="tabular-nums">{partitioned.archivedCount}</span>
          </div>
          <ul
            aria-label={gt`Archived subagents`}
            className="m-0 flex list-none flex-col gap-1.5 p-0"
          >
            {overview.archived.map((member) => (
              <MemberCard
                key={member.key}
                member={member}
                row={props.rowByKey.get(member.key)}
                archived
                ctx={ctx}
              />
            ))}
            {extraArchivedRows.map((row) => (
              <WorkflowDescendantRow
                key={row.key}
                row={row}
                depthOverride={row.depth}
                archived
                ctx={ctx}
              />
            ))}
          </ul>
        </div>
      ) : null}

      {props.familyReadState === "failed" ? (
        <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2 text-xs text-muted-foreground">
          <span className="min-w-0 truncate">
            <T>Could not load subagents</T>
          </span>
          <Button size="xs" variant="outline" onClick={props.onRetryFamily}>
            <T>Retry</T>
          </Button>
        </div>
      ) : null}
    </div>
  );
}
