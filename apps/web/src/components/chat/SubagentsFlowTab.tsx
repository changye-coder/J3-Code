import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  sideThreadOpenIntentOf,
  type SideThreadOpenIntent,
} from "@t3tools/client-runtime/side-thread";
import {
  hasCollaboratorBotIdentity,
  type CollaborationFlow,
} from "@t3tools/client-runtime/state/subagent-collaboration-view";
import type {
  EnvironmentId,
  OrchestrationV2TurnItemStatus,
  ScopedThreadRef,
  ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import { providerAccentForegroundColor } from "@t3tools/client-runtime/state/provider-instance-display";
import { useGT, useMessages } from "gt-react";
import { useId, useState } from "react";

import { BOT_AVATAR_PRESET_URLS } from "~/assets/botAvatars";
import { normalizeBotAccentColor } from "../botDisplay";
import { useBotAvatarUrl } from "../useBotAvatarUrl";
import { useSideThreadTrigger } from "~/hooks/useSideThreadTrigger";
import { cn, isMacPlatform } from "~/lib/utils";
import { linkedThreadSurface } from "~/linkedThreadSurface";
import { useQuietThreadShell } from "~/state/entities";
import { useEnvironment } from "~/state/environments";
import { useLinkedThreadOpener } from "~/state/linkedThreadView";
import { orchestrationEnvironment } from "~/state/orchestration";
import { useEnvironmentQuery } from "~/state/query";

import { FlowProviderGlyph } from "./FlowProviderGlyph";
import { threadRelationshipStatusLabel } from "./ThreadRelationshipIcon";
import {
  deriveFlowGraphLayout,
  resolveCollaboratorModelDisplay,
  type FlowGraphNodeLayout,
} from "./threadSubagentsPanel.logic";

function truncateSvgText(text: string, maxChars: number): string {
  const chars = Array.from(text);
  if (chars.length <= maxChars) return text;
  if (maxChars <= 1) return "…";
  return `${chars
    .slice(0, maxChars - 1)
    .join("")
    .trimEnd()}…`;
}

function nodeStatusColor(input: {
  readonly status: OrchestrationV2TurnItemStatus;
  readonly isActive: boolean;
  readonly needsAttention: boolean;
}): string {
  if (input.needsAttention) return "var(--warning)";
  if (input.isActive) return "var(--info)";
  if (input.status === "failed") return "var(--destructive)";
  if (input.status === "completed") return "var(--success)";
  return "var(--muted-foreground)";
}

function FlowNode(props: {
  readonly entry: FlowGraphNodeLayout;
  readonly clipId: string;
  readonly threadRef: ScopedThreadRef;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly providersByEnvironment?:
    | ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>
    | undefined;
  readonly openSurfaceIds: ReadonlySet<string>;
  readonly selectedNodeId: string | null;
  readonly onSelectNode: (nodeId: string) => void;
  readonly onOpenSideThread: (threadId: ThreadId, intent: SideThreadOpenIntent) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const trigger = useSideThreadTrigger();
  const avatarId = useId().replaceAll(":", "");
  const { node, x, y, width, height } = props.entry;
  const avatarClipId = `${avatarId}-avatar-${node.id.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
  const rawLabel =
    node.identity.kind === "coordinator" && !hasCollaboratorBotIdentity(node.identity)
      ? gt`Coordinator`
      : node.identity.label;
  const remoteChild = node.childThreadId === null ? node.remoteChild : null;
  const remoteRef = remoteChild
    ? scopeThreadRef(remoteChild.environmentId, remoteChild.threadId)
    : null;
  const remoteShell = useQuietThreadShell(remoteRef);
  const remoteConnected =
    useEnvironment(remoteChild?.environmentId ?? null)?.connection.phase === "connected";
  const remoteTitles = useEnvironmentQuery(
    remoteRef !== null && remoteConnected && remoteShell === null
      ? orchestrationEnvironment.threadTitles({
          environmentId: remoteRef.environmentId,
          input: { threadIds: [remoteRef.threadId] },
        })
      : null,
  );
  const remoteTitle =
    remoteShell?.title?.trim() ||
    (remoteRef !== null ? remoteTitles.data?.[remoteRef.threadId]?.trim() : undefined) ||
    rawLabel;
  const displayLabel = remoteChild !== null ? remoteTitle : rawLabel;
  const remoteOpener = useLinkedThreadOpener(
    props.threadRef,
    remoteChild ?? undefined,
    remoteTitle,
  );
  const clickable = node.childThreadId !== null || remoteOpener !== null;
  const remoteSurfaceId =
    remoteChild !== null
      ? linkedThreadSurface({
          viaEnvironmentId: props.threadRef.environmentId,
          environmentId: remoteChild.environmentId,
          threadId: remoteChild.threadId,
          label: remoteChild.label,
          title: remoteTitle,
        }).id
      : null;
  const isOpen =
    (node.childThreadId !== null && props.openSurfaceIds.has(`thread:${node.childThreadId}`)) ||
    (remoteSurfaceId !== null && props.openSurfaceIds.has(remoteSurfaceId));
  const isSelected = props.selectedNodeId === node.id || isOpen;
  const statusColor = nodeStatusColor(node);
  const effectiveProviders =
    remoteChild !== null
      ? props.providersByEnvironment?.get(remoteChild.environmentId)
      : props.providers;
  const provider =
    node.identity.providerInstanceId !== null
      ? effectiveProviders?.find((entry) => entry.instanceId === node.identity.providerInstanceId)
      : undefined;
  const resolvedDriver = node.identity.driverKind ?? provider?.driver ?? null;
  const providerIconUrl = provider?.iconUrl ?? null;
  const rawAvatarUrl = node.identity.avatarUrl?.trim() || null;
  const { url: resolvedAvatarUrl } = useBotAvatarUrl(
    remoteChild?.environmentId ?? props.threadRef.environmentId,
    rawAvatarUrl,
  );
  const botAvatarSrc =
    resolvedAvatarUrl ??
    (node.identity.avatarPresetId ? BOT_AVATAR_PRESET_URLS[node.identity.avatarPresetId] : null);
  const badgeLabel = node.identity.badgeText?.trim() || null;
  const badgeAccent = normalizeBotAccentColor(node.identity.accentColor);
  const badgeFill = badgeAccent ?? "var(--primary)";
  const badgeForeground = badgeAccent
    ? providerAccentForegroundColor(badgeAccent)
    : "var(--primary-foreground)";
  const badgeText = badgeLabel === null ? null : truncateSvgText(badgeLabel, 2);
  const badgeWidth =
    badgeText === null ? 0 : Math.max(11, Math.ceil(Array.from(badgeText).length * 4.8 + 4));
  const { modelLabel, effort } = resolveCollaboratorModelDisplay(node.identity, effectiveProviders);
  const roleLabel =
    node.identity.role !== "subagent" &&
    node.identity.role !== "coordinator" &&
    node.identity.role.toLowerCase() !== displayLabel.toLowerCase()
      ? node.identity.role
      : null;
  const subtitle =
    modelLabel !== null && effort !== null
      ? `${modelLabel} · ${effort}`
      : (modelLabel ??
        roleLabel ??
        (remoteChild !== null
          ? gt`on ${{ label: remoteChild.label }}`
          : threadRelationshipStatusLabel(node.status, m)));

  const turnLabel = node.turnCount > 1 ? `×${node.turnCount}` : null;
  const turnPillWidth =
    turnLabel !== null ? Math.max(22, Math.ceil(10 + turnLabel.length * 5.5)) : 0;
  const turnBadgeReserve = turnPillWidth > 0 ? turnPillWidth + 6 : 0;
  const textAvailableWidth = Math.max(32, width - 46 - turnBadgeReserve);
  const textMaxChars = Math.max(8, Math.floor(textAvailableWidth / 6.5));
  const subMaxChars = Math.max(10, Math.floor((width - 46) / 5.6));
  const titleText = truncateSvgText(displayLabel, textMaxChars);
  const subtitleText = truncateSvgText(subtitle, subMaxChars);

  const avatarCx = x + 19;
  const avatarCy = y + height / 2;
  const openThisNode = (intent: SideThreadOpenIntent) => {
    props.onSelectNode(node.id);
    if (node.childThreadId !== null) {
      props.onOpenSideThread(node.childThreadId, intent);
    } else if (remoteOpener !== null) {
      remoteOpener.open(intent);
    }
  };
  const triggerProps = clickable
    ? trigger(
        openThisNode,
        remoteOpener !== null ? { panel: remoteOpener.mode === "linked" } : undefined,
      )
    : null;
  const interactive = triggerProps?.onClick !== undefined;

  return (
    <g
      data-flow-node={node.id}
      data-selected={isSelected ? "true" : "false"}
      role={interactive ? "button" : undefined}
      tabIndex={interactive ? 0 : undefined}
      aria-label={interactive ? gt`Open ${{ label: displayLabel }}` : displayLabel}
      onClick={triggerProps?.onClick}
      onMouseDown={triggerProps?.onMouseDown}
      onAuxClick={triggerProps?.onAuxClick}
      onContextMenu={triggerProps?.onContextMenu}
      onKeyDown={
        interactive
          ? (event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                openThisNode(sideThreadOpenIntentOf(event, isMacPlatform(navigator.platform)));
              }
            }
          : undefined
      }
      className={cn("group/flow-node outline-none", interactive && "cursor-pointer")}
    >
      <title>{`${displayLabel} (${threadRelationshipStatusLabel(node.status, m)}): ${subtitle}`}</title>
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        rx={8}
        fill={node.needsAttention ? "var(--warning-surface)" : "var(--card)"}
        stroke={
          isSelected
            ? "var(--primary)"
            : node.needsAttention
              ? "var(--warning)"
              : node.status === "failed"
                ? "var(--destructive)"
                : "var(--border)"
        }
        strokeWidth={
          isSelected
            ? 2
            : node.needsAttention || node.status === "failed"
              ? 1.25
              : node.id === "coordinator"
                ? 1.25
                : 1
        }
        className={cn(
          "transition-colors duration-150 motion-reduce:transition-none",
          interactive &&
            "group-hover/flow-node:stroke-primary/80 group-focus-visible/flow-node:stroke-ring",
        )}
      />

      <circle
        aria-hidden="true"
        cx={avatarCx}
        cy={avatarCy}
        r={11}
        fill="var(--muted)"
        stroke={statusColor}
        strokeWidth={1.5}
        className="transition-colors duration-150 motion-reduce:transition-none"
      />
      {botAvatarSrc !== null ? (
        <>
          <defs>
            <clipPath id={avatarClipId}>
              <circle cx={avatarCx} cy={avatarCy} r={11} />
            </clipPath>
          </defs>
          <image
            href={botAvatarSrc}
            x={avatarCx - 11}
            y={avatarCy - 11}
            width={22}
            height={22}
            preserveAspectRatio="xMidYMid slice"
            clipPath={`url(#${avatarClipId})`}
            aria-hidden="true"
          />
          <circle
            aria-hidden="true"
            cx={avatarCx}
            cy={avatarCy}
            r={11}
            fill="none"
            stroke={statusColor}
            strokeWidth={1.5}
            className="transition-colors duration-150 motion-reduce:transition-none"
          />
        </>
      ) : (
        <FlowProviderGlyph
          driverKind={resolvedDriver}
          iconUrl={providerIconUrl}
          cx={avatarCx}
          cy={avatarCy}
          size={14}
        />
      )}
      {badgeText !== null ? (
        <g aria-hidden="true" transform={`translate(${avatarCx + 8}, ${avatarCy - 8})`}>
          <rect
            x={-badgeWidth / 2}
            y={-5}
            width={badgeWidth}
            height={10}
            rx={5}
            fill={badgeFill}
            stroke="var(--card)"
            strokeWidth={1}
          />
          <text
            x={0}
            y={0}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={6.5}
            fontWeight={700}
            fill={badgeForeground}
          >
            {badgeText}
          </text>
        </g>
      ) : null}
      <circle
        aria-hidden="true"
        cx={avatarCx + 8}
        cy={avatarCy + 8}
        r={3.5}
        fill={statusColor}
        stroke="var(--card)"
        strokeWidth={1.25}
      />

      <g clipPath={`url(#${props.clipId})`}>
        <text x={x + 38} y={y + 19} fontSize={11} fontWeight={600} fill="var(--foreground)">
          {titleText}
        </text>
        <text x={x + 38} y={y + 34} fontSize={9.5} fill="var(--muted-foreground)">
          {subtitleText}
        </text>
      </g>

      {turnLabel !== null ? (
        <g
          aria-hidden="true"
          transform={`translate(${x + width - turnPillWidth / 2 - 6}, ${y + 14})`}
        >
          <rect
            x={-turnPillWidth / 2}
            y={-7}
            width={turnPillWidth}
            height={14}
            rx={7}
            fill="var(--muted)"
            stroke={statusColor}
            strokeWidth={1}
          />
          <text
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={8.5}
            fontWeight={600}
            fill="var(--foreground)"
          >
            {turnLabel}
          </text>
        </g>
      ) : null}
    </g>
  );
}

export function SubagentsFlowTab(props: {
  readonly flow: CollaborationFlow;
  readonly threadRef: ScopedThreadRef;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly providersByEnvironment?:
    | ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>
    | undefined;
  readonly openSurfaceIds: ReadonlySet<string>;
  readonly onOpenSideThread: (threadId: ThreadId, intent: SideThreadOpenIntent) => void;
}) {
  const gt = useGT();
  const markerId = useId().replaceAll(":", "");
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const layout = deriveFlowGraphLayout(props.flow);
  const arrowActiveId = `${markerId}-arrow-active`;
  const arrowWarningId = `${markerId}-arrow-warning`;
  const arrowFailedId = `${markerId}-arrow-failed`;
  const arrowMutedId = `${markerId}-arrow-muted`;

  return (
    <div className="flex flex-col gap-2 p-2">
      <svg
        data-slot="subagents-flow-graph"
        role="group"
        aria-label={gt`Agent collaboration hierarchy`}
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        className="mx-auto block h-auto w-full max-w-md select-none"
      >
        <defs>
          <marker
            id={arrowActiveId}
            viewBox="0 0 6 6"
            refX="5"
            refY="3"
            markerWidth="5"
            markerHeight="5"
            orient="auto"
          >
            <path d="M 0 0.5 L 5.5 3 L 0 5.5 Z" fill="var(--info)" />
          </marker>
          <marker
            id={arrowWarningId}
            viewBox="0 0 6 6"
            refX="5"
            refY="3"
            markerWidth="5"
            markerHeight="5"
            orient="auto"
          >
            <path d="M 0 0.5 L 5.5 3 L 0 5.5 Z" fill="var(--warning)" />
          </marker>
          <marker
            id={arrowFailedId}
            viewBox="0 0 6 6"
            refX="5"
            refY="3"
            markerWidth="5"
            markerHeight="5"
            orient="auto"
          >
            <path d="M 0 0.5 L 5.5 3 L 0 5.5 Z" fill="var(--destructive)" />
          </marker>
          <marker
            id={arrowMutedId}
            viewBox="0 0 6 6"
            refX="5"
            refY="3"
            markerWidth="5"
            markerHeight="5"
            orient="auto"
          >
            <path d="M 0 0.5 L 5.5 3 L 0 5.5 Z" fill="var(--border)" />
          </marker>
          {layout.nodes.map((entry, index) => (
            <clipPath key={entry.node.id} id={`${markerId}-clip-${index}`}>
              <rect
                x={entry.x + 36}
                y={entry.y + 4}
                width={Math.max(16, entry.width - 42)}
                height={entry.height - 8}
              />
            </clipPath>
          ))}
        </defs>

        <g aria-hidden="true">
          {layout.edges.map((entry) => {
            const { edge } = entry;
            const needsAttention = edge.needsAttention || entry.needsAttention;
            const runningEdge = edge.isActive && !needsAttention && edge.status === "running";
            const stroke = needsAttention
              ? "var(--warning)"
              : edge.isActive
                ? "var(--info)"
                : edge.status === "failed"
                  ? "var(--destructive)"
                  : "var(--border)";
            const marker = needsAttention
              ? arrowWarningId
              : edge.isActive
                ? arrowActiveId
                : edge.status === "failed"
                  ? arrowFailedId
                  : arrowMutedId;
            const isTrunk = edge.fromId === "coordinator";
            const strokeWidth = needsAttention || edge.isActive ? 2 : isTrunk ? 1.75 : 1.25;
            const strokeOpacity =
              needsAttention || edge.isActive || edge.status === "failed"
                ? 1
                : isTrunk
                  ? 0.9
                  : 0.65;
            return (
              <g
                key={edge.id}
                data-flow-edge={edge.id}
                data-flow-edge-active={edge.isActive ? "true" : "false"}
              >
                <path
                  d={entry.path}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={strokeWidth}
                  strokeOpacity={strokeOpacity}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  markerEnd={`url(#${marker})`}
                  className={cn(
                    runningEdge && "subagents-flow-edge-active",
                    "transition-[stroke,stroke-width,stroke-opacity] duration-150 motion-reduce:transition-none",
                  )}
                />
              </g>
            );
          })}
        </g>

        <g>
          {layout.nodes.map((entry, index) => (
            <FlowNode
              key={entry.node.id}
              entry={entry}
              clipId={`${markerId}-clip-${index}`}
              threadRef={props.threadRef}
              providers={props.providers}
              providersByEnvironment={props.providersByEnvironment}
              openSurfaceIds={props.openSurfaceIds}
              selectedNodeId={selectedNodeId}
              onSelectNode={setSelectedNodeId}
              onOpenSideThread={props.onOpenSideThread}
            />
          ))}
        </g>
      </svg>
    </div>
  );
}
