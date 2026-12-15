import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  sideThreadOpenIntentOf,
  type SideThreadOpenIntent,
} from "@t3tools/client-runtime/side-thread";
import type {
  CollaborationFlow,
  CollaborationFlowNode,
} from "@t3tools/client-runtime/state/subagent-collaboration-view";
import type {
  OrchestrationV2TurnItemStatus,
  ProviderDriverKind,
  ScopedThreadRef,
  ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useId, useState } from "react";

import { useSideThreadTrigger } from "~/hooks/useSideThreadTrigger";
import { cn, isMacPlatform } from "~/lib/utils";
import { linkedThreadSurface } from "~/linkedThreadSurface";
import { useQuietThreadShell } from "~/state/entities";
import { useEnvironment } from "~/state/environments";
import { useLinkedThreadOpener } from "~/state/linkedThreadView";
import { orchestrationEnvironment } from "~/state/orchestration";
import { useEnvironmentQuery } from "~/state/query";

import { threadRelationshipStatusLabel } from "./ThreadRelationshipIcon";
import {
  deriveFlowGraphLayout,
  resolveCollaboratorModelDisplay,
  type FlowGraphNodeLayout,
} from "./threadSubagentsPanel.logic";

function truncateSvgText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  if (maxChars <= 1) return "…";
  return `${text.slice(0, maxChars - 1).trimEnd()}…`;
}

function driverShortGlyph(
  kind: CollaborationFlowNode["identity"]["kind"],
  driver: ProviderDriverKind | null,
): string {
  if (kind === "coordinator") return "★";
  switch (driver) {
    case "codex":
      return "CX";
    case "claudeAgent":
    case "anthropic":
      return "CL";
    case "antigravity":
      return "AG";
    case "cursor":
      return "CR";
    case "opencode":
      return "OC";
    case "grok":
      return "GK";
    case "kiro":
      return "KR";
    case "pi":
      return "PI";
    case "openai":
      return "OA";
    default:
      return "AI";
  }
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
  readonly threadRef: ScopedThreadRef;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly openSurfaceIds: ReadonlySet<string>;
  readonly selectedNodeId: string | null;
  readonly onSelectNode: (nodeId: string) => void;
  readonly onOpenSideThread: (threadId: ThreadId, intent: SideThreadOpenIntent) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const trigger = useSideThreadTrigger();
  const { node, x, y, width, height } = props.entry;
  const rawLabel = node.identity.kind === "coordinator" ? gt`Coordinator` : node.identity.label;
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
  const { modelLabel, effort } = resolveCollaboratorModelDisplay(node.identity, props.providers);
  const roleLabel =
    node.identity.role !== "subagent" &&
    node.identity.role !== "coordinator" &&
    node.identity.role.toLowerCase() !== rawLabel.toLowerCase()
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

  const textMaxChars = Math.max(12, Math.floor((width - 56) / 6.1));
  const subMaxChars = Math.max(14, Math.floor((width - 56) / 5.4));
  const titleText = truncateSvgText(rawLabel, textMaxChars);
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

  return (
    <g
      data-flow-node={node.id}
      data-selected={isSelected ? "true" : "false"}
      role={clickable ? "button" : undefined}
      tabIndex={clickable ? 0 : undefined}
      aria-label={clickable ? gt`Open ${{ label: rawLabel }}` : rawLabel}
      onClick={triggerProps?.onClick}
      onMouseDown={triggerProps?.onMouseDown}
      onAuxClick={triggerProps?.onAuxClick}
      onContextMenu={triggerProps?.onContextMenu}
      onKeyDown={
        clickable
          ? (event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                openThisNode(sideThreadOpenIntentOf(event, isMacPlatform(navigator.platform)));
              }
            }
          : undefined
      }
      className={cn("group/flow-node outline-none", clickable && "cursor-pointer")}
    >
      <title>{`${rawLabel} (${threadRelationshipStatusLabel(node.status, m)}): ${subtitle}`}</title>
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
        strokeWidth={isSelected ? 1.75 : 1}
        className={cn(
          "transition-colors",
          clickable &&
            "group-hover/flow-node:stroke-primary group-focus-visible/flow-node:stroke-ring",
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
      />
      <text
        aria-hidden="true"
        x={avatarCx}
        y={avatarCy}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={8}
        fontWeight={700}
        fill="var(--foreground)"
      >
        {driverShortGlyph(node.identity.kind, node.identity.driverKind)}
      </text>
      <circle
        aria-hidden="true"
        cx={avatarCx + 8}
        cy={avatarCy + 8}
        r={3.5}
        fill={statusColor}
        stroke="var(--card)"
        strokeWidth={1.25}
      />

      <text x={x + 38} y={y + 19} fontSize={11} fontWeight={600} fill="var(--foreground)">
        {titleText}
      </text>
      <text x={x + 38} y={y + 34} fontSize={9.5} fill="var(--muted-foreground)">
        {subtitleText}
      </text>
    </g>
  );
}

export function SubagentsFlowTab(props: {
  readonly flow: CollaborationFlow;
  readonly threadRef: ScopedThreadRef;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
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
        </defs>

        <g aria-hidden="true">
          {layout.edges.map((entry) => {
            const { edge } = entry;
            const needsAttention = edge.needsAttention || entry.needsAttention;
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
                  strokeWidth={edge.isActive ? 1.75 : 1.5}
                  strokeLinecap="round"
                  markerEnd={`url(#${marker})`}
                  className={edge.isActive ? "subagents-flow-edge-active" : undefined}
                />
                {edge.turnCount > 1 ? (
                  <g transform={`translate(${entry.badgeX}, ${entry.badgeY})`}>
                    <rect
                      x={-11}
                      y={-7}
                      width={22}
                      height={14}
                      rx={7}
                      fill="var(--card)"
                      stroke={stroke}
                      strokeWidth={1}
                    />
                    <text
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize={8.5}
                      fontWeight={600}
                      fill="var(--foreground)"
                    >
                      ×{edge.turnCount}
                    </text>
                  </g>
                ) : null}
              </g>
            );
          })}
        </g>

        <g>
          {layout.nodes.map((entry) => (
            <FlowNode
              key={entry.node.id}
              entry={entry}
              threadRef={props.threadRef}
              providers={props.providers}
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
