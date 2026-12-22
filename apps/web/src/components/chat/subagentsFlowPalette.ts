import type {
  CollaborationFlow,
  CollaborationFlowDispatch,
  CollaboratorIdentity,
} from "@t3tools/client-runtime/state/subagent-collaboration-view";
import type {
  BotAvatarPresetId,
  OrchestrationV2TurnItemStatus,
  ServerProvider,
} from "@t3tools/contracts";
import { resolveModelBotAvatarPresetId } from "@t3tools/shared/botAvatars";
import * as DateTime from "effect/DateTime";

import { normalizeBotAccentColor } from "../botDisplay";

export type FlowStrandStyle = "prism" | "mono" | "solid";

export interface FlowStrandPalette {
  readonly kind: FlowStrandStyle;
  readonly color: string;
  readonly presetId: BotAvatarPresetId | null;
  readonly tier: "accent" | "preset" | "preset-shifted" | "fallback";
}

export interface FlowPresetSpec {
  readonly kind: FlowStrandStyle;
  readonly color: string;
}

export const GEMINI_PRISM_STOPS = [
  { offset: "0%", color: "#6E7CF5" },
  { offset: "32%", color: "#9B72F0" },
  { offset: "62%", color: "#DA72DF" },
  { offset: "84%", color: "#A574F2" },
  { offset: "100%", color: "#6E7CF5" },
] as const;

export const GEMINI_PRISM_CSS = "linear-gradient(135deg, #6E7CF5 0%, #9B72F0 52%, #DA72DF 100%)";

export const SIGNATURE_FLOW_PALETTE: Readonly<Record<BotAvatarPresetId, FlowPresetSpec>> = {
  gemini: { kind: "prism", color: "#9B72F0" },
  chatgpt: { kind: "mono", color: "var(--foreground)" },
  claude: { kind: "solid", color: "#D96A2B" },
  deepseek: { kind: "solid", color: "#2F7CF6" },
  grok: { kind: "solid", color: "#C8942E" },
  qwen: { kind: "solid", color: "#5B66D6" },
  kimi: { kind: "solid", color: "#3E54A3" },
  minimax: { kind: "solid", color: "#EC6B78" },
  muse: { kind: "solid", color: "#3FA0B5" },
  glm: { kind: "solid", color: "#5E6B7E" },
};

const FALLBACK_MUTED_COLORS = [
  "#6C7A89",
  "#7D748B",
  "#6A857C",
  "#8A7967",
  "#6F7F99",
  "#88727B",
] as const;

const SIBLING_HSL_SHIFTS: ReadonlyArray<{ readonly hue: number; readonly lightness: number }> = [
  { hue: 14, lightness: 8 },
  { hue: -14, lightness: -8 },
  { hue: 26, lightness: -5 },
  { hue: -26, lightness: 9 },
  { hue: 36, lightness: 6 },
];

export const BRAID_SPINE_X = 46;
export const BRAID_MAX_SLOPE = 0.48;

export interface BraidWaveSpec {
  readonly lane: number;
  readonly amp: number;
  readonly freq: number;
  readonly phase: number;
  readonly speed: number;
}

export interface BraidTrunkStrand extends BraidWaveSpec {
  readonly id: string;
  readonly baseWidth: number;
  readonly tone: "core" | "soft" | "tint";
  readonly layer: "back" | "front";
}

export const BRAID_TRUNK_STRANDS: ReadonlyArray<BraidTrunkStrand> = [
  {
    id: "trunk-core",
    lane: 0.0,
    amp: 8.2,
    freq: 0.044,
    phase: 0.4,
    speed: 0.00068,
    baseWidth: 1.55,
    tone: "core",
    layer: "back",
  },
  {
    id: "trunk-1",
    lane: -1.2,
    amp: 10.2,
    freq: 0.049,
    phase: 1.5,
    speed: 0.00082,
    baseWidth: 1.25,
    tone: "soft",
    layer: "front",
  },
  {
    id: "trunk-2",
    lane: 1.1,
    amp: 9.4,
    freq: 0.046,
    phase: 2.7,
    speed: 0.00074,
    baseWidth: 1.22,
    tone: "tint",
    layer: "back",
  },
  {
    id: "trunk-3",
    lane: -0.7,
    amp: 10.6,
    freq: 0.053,
    phase: 3.9,
    speed: 0.00088,
    baseWidth: 1.15,
    tone: "soft",
    layer: "front",
  },
  {
    id: "trunk-4",
    lane: 0.8,
    amp: 8.8,
    freq: 0.048,
    phase: 5.1,
    speed: 0.00079,
    baseWidth: 1.12,
    tone: "tint",
    layer: "back",
  },
];

const BASE_TRUNK_OPACITIES = [0.54, 0.38, 0.36, 0.33, 0.3] as const;

export function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function hexToRgb(hex: string): readonly [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, "");
  const full =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean;
  if (!/^[0-9a-f]{6}$/i.test(full)) return null;
  const n = Number.parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  const lightness = (max + min) / 2;
  if (delta === 0) return [0, 0, lightness * 100];
  const saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  let hue = 0;
  if (max === rn) hue = ((gn - bn) / delta + (gn < bn ? 6 : 0)) / 6;
  else if (max === gn) hue = ((bn - rn) / delta + 2) / 6;
  else hue = ((rn - gn) / delta + 4) / 6;
  return [hue * 360, saturation * 100, lightness * 100];
}

function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = clamp(s, 0, 100) / 100;
  const light = clamp(l, 0, 100) / 100;
  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = light - c / 2;
  let rn = 0;
  let gn = 0;
  let bn = 0;
  if (hue < 60) [rn, gn, bn] = [c, x, 0];
  else if (hue < 120) [rn, gn, bn] = [x, c, 0];
  else if (hue < 180) [rn, gn, bn] = [0, c, x];
  else if (hue < 240) [rn, gn, bn] = [0, x, c];
  else if (hue < 300) [rn, gn, bn] = [x, 0, c];
  else [rn, gn, bn] = [c, 0, x];
  const toHex = (value: number) =>
    Math.round((value + m) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(rn)}${toHex(gn)}${toHex(bn)}`;
}

/** Shifts a solid hex color slightly in HSL space so sibling workers stay related yet distinct. */
export function shiftSolidHexForSibling(baseHex: string, siblingIndex: number): string {
  if (siblingIndex <= 0) return baseHex;
  const rgb = hexToRgb(baseHex);
  if (rgb === null) return baseHex;
  const [h, s, l] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
  const preset = SIBLING_HSL_SHIFTS[(siblingIndex - 1) % SIBLING_HSL_SHIFTS.length]!;
  const extraCycle = Math.floor((siblingIndex - 1) / SIBLING_HSL_SHIFTS.length);
  const nextH = h + preset.hue + extraCycle * 11;
  const nextS = clamp(s, 36, 86);
  const nextL = clamp(l + preset.lightness + (extraCycle % 2 === 0 ? 0 : 4), 34, 70);
  return hslToHex(nextH, nextS, nextL);
}

export function resolveFlowPaletteForIdentity(
  identity: Pick<
    CollaboratorIdentity,
    "accentColor" | "avatarPresetId" | "model" | "driverKind" | "providerInstanceId"
  >,
  provider?: Pick<ServerProvider, "accentColor" | "driver"> | undefined,
  fallbackKey = "",
): FlowStrandPalette {
  const explicitAccent =
    normalizeBotAccentColor(identity.accentColor) ?? normalizeBotAccentColor(provider?.accentColor);
  const presetId =
    identity.avatarPresetId ??
    resolveModelBotAvatarPresetId({
      model: identity.model,
      driver: identity.driverKind ?? provider?.driver ?? null,
    });
  if (explicitAccent !== null) {
    return {
      kind: "solid",
      color: explicitAccent,
      presetId: presetId ?? null,
      tier: "accent",
    };
  }
  if (presetId !== null) {
    const spec = SIGNATURE_FLOW_PALETTE[presetId];
    return {
      kind: spec.kind,
      color: spec.color,
      presetId,
      tier: "preset",
    };
  }
  const seed = `${identity.providerInstanceId ?? ""}|${identity.driverKind ?? ""}|${identity.model ?? ""}|${fallbackKey}`;
  const muted = FALLBACK_MUTED_COLORS[hashString(seed) % FALLBACK_MUTED_COLORS.length]!;
  return {
    kind: "solid",
    color: muted,
    presetId: null,
    tier: "fallback",
  };
}

/** Resolves worker strand palettes: explicit accent, preset, sibling HSL shift, then muted fallback. */
export function resolveWorkerFlowPalettes(
  workers: ReadonlyArray<{
    readonly workerKey: string;
    readonly identity: Pick<
      CollaboratorIdentity,
      "accentColor" | "avatarPresetId" | "model" | "driverKind" | "providerInstanceId"
    >;
    readonly provider?: Pick<ServerProvider, "accentColor" | "driver"> | undefined;
  }>,
): ReadonlyMap<string, FlowStrandPalette> {
  const result = new Map<string, FlowStrandPalette>();
  const solidPresetCounts = new Map<string, number>();

  for (const worker of workers) {
    if (result.has(worker.workerKey)) continue;
    const base = resolveFlowPaletteForIdentity(worker.identity, worker.provider, worker.workerKey);
    if (base.tier === "preset" && base.kind === "solid") {
      const key = base.color.toLowerCase();
      const siblingIndex = solidPresetCounts.get(key) ?? 0;
      solidPresetCounts.set(key, siblingIndex + 1);
      if (siblingIndex > 0) {
        result.set(worker.workerKey, {
          ...base,
          color: shiftSolidHexForSibling(base.color, siblingIndex),
          tier: "preset-shifted",
        });
        continue;
      }
    }
    result.set(worker.workerKey, base);
  }
  return result;
}

/** Computes target trunk strand opacities so the braid maintains at least 6 woven strands. */
export function targetTrunkOpacities(workerCount: number): number[] {
  const needed = Math.max(1, 6 - workerCount);
  return BASE_TRUNK_OPACITIES.map((base, idx) => {
    if (idx >= needed) return 0;
    if (idx === 0 && workerCount >= 5) return 0.24;
    if (idx === 0 && workerCount === 4) return 0.34;
    return base;
  });
}

export function deriveWorkerWaveSpec(workerKey: string, orderIndex: number): BraidWaveSpec {
  const h = hashString(workerKey);
  const laneOptions = [-1.4, 0.6, -0.8, 1.2, -0.5, 0.9, -1.1, 0.4];
  const lane = laneOptions[(orderIndex + (h % laneOptions.length)) % laneOptions.length]!;
  const amp = 8.2 + ((h % 100) / 100) * 2.2;
  const freq = 0.044 + (((h >>> 8) % 100) / 100) * 0.009;
  const phase = (orderIndex * 1.45 + ((h >>> 16) % 628) / 100) % (Math.PI * 2);
  const speed = 0.00074 + (((h >>> 24) % 100) / 100) * 0.0002;
  return { lane, amp, freq, phase, speed };
}

export function computeBraidDensityScale(dispatchCount: number): number {
  if (dispatchCount <= 16) return 1;
  return clamp(1 - (dispatchCount - 16) * 0.015, 0.55, 1);
}

export function computeSpineX(
  strand: BraidWaveSpec,
  y: number,
  t: number,
  densityScale = 1,
): number {
  const fan = Math.min(1, y / 22);
  const wave = Math.sin(y * strand.freq + strand.phase + t * strand.speed) * strand.amp;
  const microHarmonic =
    Math.cos(y * strand.freq * 0.58 - t * strand.speed * 0.65 + strand.phase) * 2.0;
  return BRAID_SPINE_X + (strand.lane + wave + microHarmonic) * fan * densityScale;
}

export function computeSpineSlope(
  strand: BraidWaveSpec,
  y: number,
  t: number,
  densityScale = 1,
): number {
  const dy = 2;
  const raw =
    (computeSpineX(strand, y + dy, t, densityScale) -
      computeSpineX(strand, Math.max(0, y - dy), t, densityScale)) /
    (2 * dy);
  return clamp(raw, -BRAID_MAX_SLOPE, BRAID_MAX_SLOPE);
}

export function appendSpinePathCommands(
  cmds: string[],
  strand: BraidWaveSpec,
  y0: number,
  y1: number,
  t: number,
  isStart: boolean,
  densityScale = 1,
): void {
  const step = 8;
  const pts: Array<readonly [number, number]> = [];
  for (let y = y0; y <= y1; y += step) {
    pts.push([computeSpineX(strand, y, t, densityScale), y]);
  }
  if (pts.length === 0 || pts[pts.length - 1]![1] < y1 - 0.5) {
    pts.push([computeSpineX(strand, y1, t, densityScale), y1]);
  }
  if (isStart) {
    cmds.push(`M ${pts[0]![0].toFixed(1)} ${pts[0]![1].toFixed(1)}`);
  } else {
    cmds.push(`L ${pts[0]![0].toFixed(1)} ${pts[0]![1].toFixed(1)}`);
  }
  for (let i = 1; i < pts.length - 1; i += 1) {
    const c = pts[i]!;
    const n = pts[i + 1]!;
    const mx = (c[0] + n[0]) * 0.5;
    const my = (c[1] + n[1]) * 0.5;
    cmds.push(`Q ${c[0].toFixed(1)} ${c[1].toFixed(1)}, ${mx.toFixed(1)} ${my.toFixed(1)}`);
  }
  const last = pts[pts.length - 1]!;
  if (pts.length > 1) {
    cmds.push(`L ${last[0].toFixed(1)} ${last[1].toFixed(1)}`);
  }
}

export type FlowBranchStatus = "working" | "attention" | "failed" | "done";

export function resolveFlowBranchStatus(
  status: OrchestrationV2TurnItemStatus,
  needsAttention: boolean,
): FlowBranchStatus {
  if (needsAttention || status === "waiting") return "attention";
  if (status === "running" || status === "pending") return "working";
  if (status === "failed") return "failed";
  return "done";
}

/**
 * Defensive continuity guard: only the final active/waiting turn of a worker stays open.
 * Earlier turns on the same worker always close gracefully into the spine so a strand never snaps.
 */
export function shouldBranchStayOpen(isLastOfWorker: boolean, status: FlowBranchStatus): boolean {
  return isLastOfWorker && (status === "working" || status === "attention");
}

export interface FlowDispatchMetrics {
  readonly reach: number;
  readonly restSpan: number;
  readonly gapBefore: number;
}

export function deriveDispatchMetrics(
  dispatch: { readonly id: string; readonly workerKey: string },
  index: number,
  totalCount: number,
  stageWidth: number,
): FlowDispatchMetrics {
  const h = hashString(`${dispatch.id}|${dispatch.workerKey}`);
  const narrowOffset = stageWidth < 330 ? -8 : 0;
  const reachOptions = [78, 94, 82, 88, 98, 80, 90, 96];
  const reachBase = reachOptions[(index + (h % reachOptions.length)) % reachOptions.length]!;
  const reach = clamp(reachBase + narrowOffset, 68, 98);
  const compact = totalCount >= 24;
  const spanScale = totalCount <= 2 ? 1.08 : compact ? 0.9 : 1;
  const restSpan = Math.round((46 + (h % 8)) * spanScale);
  const gapBefore =
    totalCount <= 2
      ? index === 0
        ? 40
        : 48
      : totalCount <= 4
        ? index === 0
          ? 28
          : 30
        : compact
          ? index === 0
            ? 12
            : 8
          : index === 0
            ? 16
            : 10 + (h % 8);
  return { reach, restSpan, gapBefore };
}

export function buildBranchSegmentCommands(input: {
  readonly cmds: string[];
  readonly strand: BraidWaveSpec;
  readonly startY: number;
  readonly endY: number;
  readonly anchorY: number;
  readonly apexX: number;
  readonly open: number;
  readonly t: number;
  readonly densityScale: number;
}): { readonly dotX: number; readonly dotY: number } {
  const { cmds, strand, startY, endY, anchorY, apexX, open, t, densityScale } = input;
  const sx = computeSpineX(strand, startY, t, densityScale);
  const slopeIn = computeSpineSlope(strand, startY, t, densityScale);
  const topSpan = Math.max(12, anchorY - startY);
  const c1x = sx + slopeIn * topSpan * 0.45;
  const c1y = startY + topSpan * 0.56;
  const c2x = apexX;
  const c2y = anchorY - topSpan * 0.44;
  cmds.push(
    `C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${apexX.toFixed(1)} ${anchorY.toFixed(1)}`,
  );

  const ex = computeSpineX(strand, endY, t, densityScale);
  const slopeOut = computeSpineSlope(strand, endY, t, densityScale);
  const botSpan = Math.max(12, endY - anchorY);

  const openTipX = apexX + 7;
  const openTipY = anchorY + 14;
  const targetX = ex * (1 - open) + openTipX * open;
  const targetY = endY * (1 - open) + openTipY * open;

  const r1x = apexX;
  const r1y = (anchorY + botSpan * 0.44) * (1 - open) + (anchorY + 6.5) * open;
  const r2x = (ex - slopeOut * botSpan * 0.45) * (1 - open) + (apexX + 4) * open;
  const r2y = (endY - botSpan * 0.56) * (1 - open) + (anchorY + 11.5) * open;
  cmds.push(
    `C ${r1x.toFixed(1)} ${r1y.toFixed(1)}, ${r2x.toFixed(1)} ${r2y.toFixed(1)}, ${targetX.toFixed(1)} ${targetY.toFixed(1)}`,
  );

  return {
    dotX: open > 0.5 ? targetX : apexX,
    dotY: open > 0.5 ? targetY : anchorY,
  };
}

/**
 * Uses `flow.timeline.dispatches` when populated; falls back to synthesizing minimal timeline entries
 * from non-coordinator `flow.nodes` so partial fixtures never drop visible workers.
 */
export function resolveFlowTimelineDispatches(
  flow: CollaborationFlow,
): ReadonlyArray<CollaborationFlowDispatch> {
  if (flow.timeline.dispatches.length > 0) {
    return flow.timeline.dispatches;
  }
  const fallbackEpoch = DateTime.formatIso(DateTime.makeUnsafe(0));
  return flow.nodes
    .filter((node) => node.id !== "coordinator")
    .map((node): CollaborationFlowDispatch => ({
      id: node.subagentId ?? (node.id as CollaborationFlowDispatch["id"]),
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
        isBot:
          (node.identity.botId ?? null) !== null ||
          (node.identity.avatarPresetId ?? null) !== null ||
          (node.identity.avatarUrl ?? null) !== null ||
          (node.identity.badgeText ?? null) !== null ||
          (node.identity.accentColor ?? null) !== null,
      },
    }));
}
