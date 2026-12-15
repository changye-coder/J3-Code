import type { SideThreadOpenIntent } from "@t3tools/client-runtime/side-thread";
import {
  filterCollaborationFeed,
  type CollaborationFeedDirectiveItem,
  type CollaborationFeedFilter,
  type CollaborationFeedReportItem,
  type CollaborationFeedTurn,
  type CollaborationReportStatus,
} from "@t3tools/client-runtime/state/subagent-collaboration-view";
import type { EnvironmentId, ServerProvider, ThreadId } from "@t3tools/contracts";
import { msg, part, plural, T, useGT, useMessages } from "gt-react";
import { ArrowRightIcon, ChevronDownIcon, MessageSquareIcon } from "lucide-react";
import { useState } from "react";

import { RelativeTime } from "~/components/RelativeTime";
import { useSideThreadTrigger } from "~/hooks/useSideThreadTrigger";
import type { MessageResolver } from "~/i18n/messages";
import { cn } from "~/lib/utils";

import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { CollaboratorAvatar } from "./CollaboratorIdentity";
import { resolveCollaboratorModelDisplay } from "./threadSubagentsPanel.logic";

function formatReportElapsedMs(elapsedMs: number | null, resolve: MessageResolver): string | null {
  if (elapsedMs === null || !Number.isFinite(elapsedMs)) return null;
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  if (minutes === 0) {
    return resolve(msg({ context: "elapsed time, seconds" })`${{ seconds: totalSeconds }}s`);
  }
  const hours = Math.floor(minutes / 60);
  if (hours === 0) {
    return resolve(
      msg({
        context: "elapsed time, minutes and seconds",
      })`${{ minutes }}m ${{ seconds: String(totalSeconds % 60).padStart(2, "0") }}s`,
    );
  }
  return resolve(
    msg({
      context: "elapsed time, hours and minutes",
    })`${{ hours }}h ${{ minutes: String(minutes % 60).padStart(2, "0") }}m`,
  );
}

const REPORT_BADGE_VARIANT: Record<
  CollaborationReportStatus,
  "info" | "warning" | "success" | "error" | "secondary"
> = {
  working: "info",
  needs_attention: "warning",
  completed: "success",
  failed: "error",
  cancelled: "secondary",
};

function DirectiveCard(props: {
  readonly item: CollaborationFeedDirectiveItem;
  readonly environmentId: EnvironmentId;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly expanded: boolean;
  readonly onToggleExpand: () => void;
  readonly onOpenSideThread: (threadId: ThreadId, intent: SideThreadOpenIntent) => void;
}) {
  const gt = useGT();
  const trigger = useSideThreadTrigger();
  const { item } = props;
  const { modelLabel, effort } = resolveCollaboratorModelDisplay(item.to, props.providers);
  const modelText =
    modelLabel !== null && effort !== null ? `${modelLabel} · ${effort}` : (modelLabel ?? effort);
  const hasFullPrompt =
    !item.isCompacted &&
    item.fullText.trim().length > 0 &&
    item.fullText.trim() !== item.preview.trim();
  const bodyText = props.expanded && hasFullPrompt ? item.fullText : item.preview;
  const openProps =
    item.childThreadId !== null
      ? trigger((intent) => props.onOpenSideThread(item.childThreadId!, intent))
      : null;

  return (
    <article
      data-slot="subagents-feed-item"
      data-feed-kind="directive"
      className="flex flex-col gap-1.5 rounded-lg border border-border/60 bg-card/60 p-2.5"
    >
      <div className="flex min-w-0 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground">
          <CollaboratorAvatar
            identity={item.to}
            environmentId={props.environmentId}
            className="size-5"
          />
          <span className="shrink-0 text-muted-foreground">
            <T>Coordinator</T>
          </span>
          <ArrowRightIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
          <span className="min-w-0 truncate">{item.to.label}</span>
        </div>
        <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
          <RelativeTime timestamp={item.timestamp} />
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1">
        <Badge variant={item.dispatchKind === "new" ? "info" : "outline"} size="sm">
          {item.dispatchKind === "new" ? gt`New` : gt`Resume #${{ index: item.memberTurnIndex }}`}
        </Badge>
        {modelText !== null ? (
          <Badge variant="secondary" size="sm">
            <span className="max-w-40 truncate">{modelText}</span>
          </Badge>
        ) : null}
      </div>

      {bodyText.length > 0 ? (
        <p
          className={cn(
            "text-xs leading-relaxed whitespace-pre-wrap text-foreground/90",
            !props.expanded && "line-clamp-3",
          )}
        >
          {bodyText}
        </p>
      ) : null}

      {item.isCompacted ? (
        <p className="text-2xs italic text-muted-foreground">
          <T>Prompt compacted in history</T>
        </p>
      ) : null}

      {hasFullPrompt || openProps !== null ? (
        <div className="flex items-center justify-between gap-2 pt-0.5">
          {hasFullPrompt ? (
            <Button
              variant="ghost-muted"
              size="micro"
              aria-expanded={props.expanded}
              onClick={props.onToggleExpand}
            >
              <ChevronDownIcon
                aria-hidden
                className={cn("size-3 transition-transform", props.expanded && "rotate-180")}
              />
              {props.expanded ? <T>Show less</T> : <T>Show full prompt</T>}
            </Button>
          ) : (
            <span />
          )}
          {openProps !== null ? (
            <Button variant="ghost-muted" size="micro" {...openProps}>
              <MessageSquareIcon aria-hidden className="size-3" />
              <T>Open chat</T>
            </Button>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

function ReportCard(props: {
  readonly item: CollaborationFeedReportItem;
  readonly environmentId: EnvironmentId;
  readonly expanded: boolean;
  readonly onToggleExpand: () => void;
  readonly onOpenSideThread: (threadId: ThreadId, intent: SideThreadOpenIntent) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const trigger = useSideThreadTrigger();
  const { item } = props;
  const elapsedLabel = formatReportElapsedMs(item.elapsedMs, m);
  const statusLabel =
    item.status === "working"
      ? gt`Working`
      : item.status === "needs_attention"
        ? gt`Needs attention`
        : item.status === "completed"
          ? gt`Completed`
          : item.status === "failed"
            ? gt`Failed`
            : gt`Cancelled`;
  const active = item.status === "working" || item.status === "needs_attention";
  const detailText = active ? (item.progress ?? item.preview) : (item.preview ?? item.fullText);
  const hasExpandableDetail =
    !active &&
    !item.isCompacted &&
    item.fullText !== null &&
    item.preview !== null &&
    item.fullText.trim().length > item.preview.trim().length;
  const displayText = props.expanded && hasExpandableDetail ? item.fullText : detailText;
  const openProps =
    item.childThreadId !== null
      ? trigger((intent) => props.onOpenSideThread(item.childThreadId!, intent))
      : null;

  return (
    <article
      data-slot="subagents-feed-item"
      data-feed-kind="report"
      className={cn(
        "flex flex-col gap-1.5 rounded-lg border p-2.5",
        item.status === "needs_attention"
          ? "border-warning/40 bg-warning-surface"
          : item.status === "failed"
            ? "border-destructive/35 bg-destructive/5"
            : "border-border/60 bg-muted/25",
      )}
    >
      <div className="flex min-w-0 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground">
          <CollaboratorAvatar
            identity={item.from}
            environmentId={props.environmentId}
            className="size-5"
          />
          {openProps !== null ? (
            <button
              type="button"
              {...openProps}
              className="min-w-0 cursor-pointer truncate text-left hover:underline focus-visible:outline-2 focus-visible:outline-ring"
            >
              {item.from.label}
            </button>
          ) : (
            <span className="min-w-0 truncate">{item.from.label}</span>
          )}
          <ArrowRightIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
          <span className="shrink-0 text-muted-foreground">
            <T>Coordinator</T>
          </span>
        </div>
        <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
          <RelativeTime timestamp={item.timestamp} />
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <Badge variant={REPORT_BADGE_VARIANT[item.status]} size="sm">
          {statusLabel}
        </Badge>
        {elapsedLabel !== null ? (
          <span className="text-2xs text-muted-foreground tabular-nums">{elapsedLabel}</span>
        ) : null}
      </div>

      {displayText !== null && displayText.length > 0 ? (
        <p
          className={cn(
            "text-xs leading-relaxed whitespace-pre-wrap",
            item.status === "failed" ? "text-destructive/90" : "text-muted-foreground",
            !props.expanded && "line-clamp-3",
          )}
        >
          {displayText}
        </p>
      ) : item.isCompacted ? (
        <p className="text-2xs italic text-muted-foreground">
          <T>Result compacted in history</T>
        </p>
      ) : null}

      {hasExpandableDetail || openProps !== null ? (
        <div className="flex items-center justify-between gap-2 pt-0.5">
          {hasExpandableDetail ? (
            <Button
              variant="ghost-muted"
              size="micro"
              aria-expanded={props.expanded}
              onClick={props.onToggleExpand}
            >
              <ChevronDownIcon
                aria-hidden
                className={cn("size-3 transition-transform", props.expanded && "rotate-180")}
              />
              {props.expanded ? <T>Show less</T> : <T>Show full report</T>}
            </Button>
          ) : (
            <span />
          )}
          {openProps !== null ? (
            <Button variant="ghost-muted" size="micro" {...openProps}>
              <MessageSquareIcon aria-hidden className="size-3" />
              <T>Open chat</T>
            </Button>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

export function SubagentsFeedTab(props: {
  readonly turns: ReadonlyArray<CollaborationFeedTurn>;
  readonly environmentId: EnvironmentId;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly onOpenSideThread: (threadId: ThreadId, intent: SideThreadOpenIntent) => void;
}) {
  const gt = useGT();
  const [filter, setFilter] = useState<CollaborationFeedFilter>("all");
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(() => new Set());

  const filteredTurns = filterCollaborationFeed(props.turns, filter);
  const toggleExpanded = (id: string) => {
    setExpandedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="flex flex-col gap-3 p-2">
      <div className="flex items-center justify-between gap-2">
        <ToggleGroup
          variant="segmented"
          size="segmented"
          aria-label={gt`Filter feed`}
          value={[filter]}
          onValueChange={(next) => {
            const candidate = next.find(
              (entry): entry is CollaborationFeedFilter =>
                entry === "all" || entry === "active_and_errors",
            );
            if (candidate) setFilter(candidate);
          }}
        >
          <Toggle value="all">
            <T>All</T>
          </Toggle>
          <Toggle value="active_and_errors">
            <T>Active &amp; errors</T>
          </Toggle>
        </ToggleGroup>
      </div>

      {filteredTurns.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border/60 px-4 py-8 text-center">
          <p className="text-xs text-muted-foreground">
            {filter === "active_and_errors" ? (
              <T>No active workers or errors</T>
            ) : (
              <T>No dispatches recorded yet</T>
            )}
          </p>
          {filter === "active_and_errors" && props.turns.length > 0 ? (
            <Button size="xs" variant="outline" onClick={() => setFilter("all")}>
              <T>Show all activity</T>
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {filteredTurns.map((turn) => (
            <section key={turn.id} className="flex flex-col gap-1.5">
              <header className="flex items-center justify-between gap-2 px-1 text-2xs text-muted-foreground">
                <span className="font-medium text-foreground">
                  {turn.turnOrdinal !== null
                    ? gt`Turn ${{ ordinal: turn.turnOrdinal }}`
                    : gt`Other activity`}
                </span>
                <span className="flex items-center gap-1.5 tabular-nums">
                  <span>
                    {gt`${plural(
                      { count: turn.dispatchCount },
                      {
                        one: part`${{ count: turn.dispatchCount }} dispatch`,
                        other: part`${{ count: turn.dispatchCount }} dispatches`,
                      },
                    )}`}
                  </span>
                  {turn.startedAt !== null ? (
                    <>
                      <span aria-hidden>·</span>
                      <RelativeTime timestamp={turn.startedAt} />
                    </>
                  ) : null}
                </span>
              </header>
              <div className="flex flex-col gap-1.5">
                {turn.items.map((item) =>
                  item.kind === "directive" ? (
                    <DirectiveCard
                      key={item.id}
                      item={item}
                      environmentId={props.environmentId}
                      providers={props.providers}
                      expanded={expandedIds.has(item.id)}
                      onToggleExpand={() => toggleExpanded(item.id)}
                      onOpenSideThread={props.onOpenSideThread}
                    />
                  ) : (
                    <ReportCard
                      key={item.id}
                      item={item}
                      environmentId={props.environmentId}
                      expanded={expandedIds.has(item.id)}
                      onToggleExpand={() => toggleExpanded(item.id)}
                      onOpenSideThread={props.onOpenSideThread}
                    />
                  ),
                )}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
