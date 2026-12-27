import {
  hasCollaboratorBotIdentity,
  type CollaborationFlow,
  type CollaborationFlowDispatch as Dispatch,
  type CollaboratorIdentity,
} from "@t3tools/client-runtime/state/subagent-collaboration-view";
import type { ServerProvider } from "@t3tools/contracts/server";
import { resolveModelBotAvatarPresetId } from "@t3tools/shared/botAvatars";
import { normalizeBotAccentColor } from "../botDisplay";

export function flowColor(identity: CollaboratorIdentity, provider?: ServerProvider) {
  const accent =
    normalizeBotAccentColor(identity.accentColor) ?? normalizeBotAccentColor(provider?.accentColor);
  const preset =
    identity.avatarPresetId ??
    resolveModelBotAvatarPresetId({
      model: identity.model,
      driver: identity.driverKind ?? provider?.driver ?? null,
    });
  const colors = {
    chatgpt: "#7b8ea8",
    claude: "#d96a2b",
    gemini: "#9b72f0",
    deepseek: "#2f7cf6",
    grok: "#c8942e",
    qwen: "#5b66d6",
    kimi: "#3e54a3",
    minimax: "#ec6b78",
    muse: "#3fa0b5",
    glm: "#5e6b7e",
  };
  return accent ?? (preset ? colors[preset] : "var(--info)");
}
export function resolveFlowTimelineDispatches(flow: CollaborationFlow): ReadonlyArray<Dispatch> {
  if (flow.timeline.dispatches.length > 0) {
    return flow.timeline.dispatches;
  }
  const fallbackEpoch = "1970-01-01T00:00:00.000Z";
  return flow.nodes
    .filter((node) => node.id !== "coordinator")
    .map((node): Dispatch => ({
      id: node.subagentId ?? (node.id as Dispatch["id"]),
      workerKey: node.id,
      childThreadId: node.childThreadId,
      parentWorkerKey: node.parentId ?? "coordinator",
      turnIndex: 1,
      totalWorkerTurns: Math.max(1, node.turnCount),
      title: node.identity.label,
      summary: null,
      status: node.status,
      createdAt: fallbackEpoch,
      startedAt: null,
      completedAt: null,
      elapsedMs: null,
      isRemote: node.remoteChild !== null,
      remote: node.remoteChild,
      identity: {
        ...node.identity,
        isBot: hasCollaboratorBotIdentity(node.identity),
      },
    }));
}

export type Status = "working" | "attention" | "failed" | "done";
export function flowLayout(
  flow: CollaborationFlow,
  dispatches: readonly Dispatch[],
  step: number | null,
) {
  const attention = new Set(flow.nodes.filter((n) => n.needsAttention).map((n) => n.id));
  const now = Date.parse(dispatches[(step ?? 0) - 1]?.startedAt ?? "");
  const tracks = new Map<string, { first: number; last: number; lane: number; status: Status }>();
  const visible = dispatches.slice(0, step ?? dispatches.length);
  const entries = visible.map((dispatch, i) => {
    const { workerKey, status, completedAt, turnIndex, totalWorkerTurns } = dispatch;
    const end = Date.parse(completedAt ?? "");
    const waiting =
      status === "waiting" || (turnIndex === totalWorkerTurns && attention.has(workerKey));
    // A step is the instant a dispatch starts. Without timing, settle previous turns by order.
    const running =
      step !== null &&
      (Number.isFinite(now) && Number.isFinite(end) ? end > now : i === step - 1 && !waiting);
    const state: Status = running
      ? "working"
      : waiting
        ? "attention"
        : status === "running" || status === "pending"
          ? "working"
          : status === "failed"
            ? "failed"
            : "done";
    const track = tracks.get(workerKey) ?? { first: i, last: i, lane: 0, status: state };
    track.last = i;
    track.status = state;
    tracks.set(workerKey, track);
    return { dispatch, track, state };
  });
  const slots = new Map<number, number>();
  let peak = 0;
  const rows = entries.map(({ dispatch, track, state }, i) => {
    if (i === track.first) {
      let lane = 1;
      while (slots.has(lane)) lane++;
      track.lane = lane;
      slots.set(lane, track.last);
      peak = Math.max(peak, lane);
    }
    let max = track.lane;
    for (const [lane, last] of slots) if (last >= i) max = Math.max(max, lane);
    if (i === track.last && state === "done") slots.delete(track.lane);
    return { dispatch, track, state, max };
  });
  const laneX = (lane: number) => 18 + lane * (peak > 4 ? 12 : 14);
  return { rows, tracks: [...tracks.values()], laneX, peak };
}

export type Layout = ReturnType<typeof flowLayout>;

function bend(from: number, to: number, center: number) {
  const dx = to - from,
    dy = Math.min(7.5, 4.4 + Math.abs(dx) * 0.08);
  const length = Math.hypot(dx, dy),
    t = Math.min(4.8, length * 0.44);
  const u = (t * dx) / length,
    v = (t * dy) / length;
  const y = center - dy / 2,
    z = center + dy / 2;
  const diagonal = `${from + u} ${y + v} L${to - u} ${z - v}`;
  return {
    start: y - t,
    end: z + t,
    diagonal,
    curve: `Q${from} ${y} ${diagonal} Q${to} ${z} ${to} ${z + t}`,
  };
}

export function railGeometry(
  x: number,
  first: number,
  last: number,
  bottom: number,
  merged: boolean,
  lead: boolean,
) {
  const enter = bend(18, x, first - 15),
    exit = merged ? bend(x, 18, last + 15) : null;
  const start = lead ? Math.max(24, enter.start - 42) : enter.start;
  const end = exit ? Math.min(bottom, exit.end + (lead ? 42 : 0)) : last;
  const d =
    `M18 ${start}V${enter.start} ${enter.curve} V${exit?.start ?? last}` +
    (exit ? ` ${exit.curve} V${end}` : "");
  const casing = `M${enter.diagonal}` + (exit ? ` M${exit.diagonal}` : "");
  return { d, casing, start, end, enter, exit };
}
