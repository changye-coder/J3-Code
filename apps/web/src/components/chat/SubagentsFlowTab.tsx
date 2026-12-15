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
  ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useId, useState } from "react";

import { useSideThreadTrigger } from "~/hooks/useSideThreadTrigger";
import { cn, isMacPlatform } from "~/lib/utils";

import { threadRelationshipStatusLabel } from "./ThreadRelationshipIcon";
import {
  deriveFlowGraphLayout,
  resolveCollaboratorModelDisplay,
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

export function SubagentsFlowTab(props: {
  readonly flow: CollaborationFlow;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly openSurfaceIds: ReadonlySet<string>;
  readonly onOpenSideThread: (threadId: ThreadId, intent: SideThreadOpenIntent) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const trigger = useSideThreadTrigger();
  const markerId = useId().replaceAll(":", "");
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const layout = deriveFlowGraphLayout(props.flow);
  const arrowActiveId = `${markerId}-arrow-active`;
  const arrowWarningId = `${markerId}-arrow-warning`;
  const arrowFailedId = `${markerId}-arrow-failed`;
  const arrowMutedId = `${markerId}-arrow-muted`;

  const openNode = (node: CollaborationFlowNode, intent: SideThreadOpenIntent) => {
    setSelectedNodeId(node.id);
    if (node.childThreadId !== null) {
      props.onOpenSideThread(node.childThreadId, intent);
    }
  };

  return (
    <div className="flex flex-col gap-2 p-2">
      <svg
        data-slot="subagents-flow-graph"
        role="img"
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

        <g>
          {layout.edges.map((entry) => {
            const { edge } = entry;
            const stroke = edge.isActive
              ? "var(--info)"
              : entry.needsAttention
                ? "var(--warning)"
                : edge.status === "failed"
                  ? "var(--destructive)"
                  : "var(--border)";
            const marker = edge.isActive
              ? arrowActiveId
              : entry.needsAttention
                ? arrowWarningId
                : edge.status === "failed"
                  ? arrowFailedId
                  : arrowMutedId;
            return (
              <g key={edge.id} data-flow-edge-active={edge.isActive ? "true" : "false"}>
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
          {layout.nodes.map((entry) => {
            const { node, x, y, width, height } = entry;
            const clickable = node.childThreadId !== null;
            const isOpen =
              node.childThreadId !== null &&
              props.openSurfaceIds.has(`thread:${node.childThreadId}`);
            const isSelected = selectedNodeId === node.id || isOpen;
            const statusColor = nodeStatusColor(node);
            const rawLabel =
              node.identity.kind === "coordinator" ? gt`Coordinator` : node.identity.label;
            const { modelLabel, effort } = resolveCollaboratorModelDisplay(
              node.identity,
              props.providers,
            );
            const roleLabel =
              node.identity.role !== "subagent" &&
              node.identity.role !== "coordinator" &&
              node.identity.role.toLowerCase() !== rawLabel.toLowerCase()
                ? node.identity.role
                : null;
            const subtitle =
              modelLabel !== null && effort !== null
                ? `${modelLabel} · ${effort}`
                : (modelLabel ?? roleLabel ?? threadRelationshipStatusLabel(node.status, m));

            const textMaxChars = Math.max(12, Math.floor((width - 56) / 6.1));
            const subMaxChars = Math.max(14, Math.floor((width - 56) / 5.4));
            const titleText = truncateSvgText(rawLabel, textMaxChars);
            const subtitleText = truncateSvgText(subtitle, subMaxChars);

            const avatarCx = x + 19;
            const avatarCy = y + height / 2;
            const triggerProps = clickable ? trigger((intent) => openNode(node, intent)) : null;

            return (
              <g
                key={node.id}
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
                          openNode(
                            node,
                            sideThreadOpenIntentOf(event, isMacPlatform(navigator.platform)),
                          );
                        }
                      }
                    : undefined
                }
                className={cn("group/flow-node outline-none", clickable && "cursor-pointer")}
              >
                <title>
                  {`${rawLabel} (${threadRelationshipStatusLabel(node.status, m)}): ${subtitle}`}
                </title>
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
                  cx={avatarCx}
                  cy={avatarCy}
                  r={11}
                  fill="var(--muted)"
                  stroke={statusColor}
                  strokeWidth={1.5}
                />
                <text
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
          })}
        </g>
      </svg>
    </div>
  );
}
