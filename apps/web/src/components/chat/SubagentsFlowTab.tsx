import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  sideThreadOpenIntentOf,
  type SideThreadOpenIntent,
} from "@t3tools/client-runtime/side-thread";
import {
  hasCollaboratorBotIdentity,
  type CollaborationFlow,
  type CollaborationFlowDispatch,
} from "@t3tools/client-runtime/state/subagent-collaboration-view";
import type { EnvironmentId, ScopedThreadRef, ServerProvider, ThreadId } from "@t3tools/contracts";
import { msg, part, plural, T, useGT, useMessages } from "gt-react";
import { useEffect, useId, useRef, useState, type CSSProperties } from "react";

import { BOT_AVATAR_PRESET_URLS } from "~/assets/botAvatars";
import { useSideThreadTrigger } from "~/hooks/useSideThreadTrigger";
import type { MessageResolver } from "~/i18n/messages";
import { isElementOfAnyWindow, useOwnerWindow } from "~/lib/ownerWindow";
import { cn, isMacPlatform } from "~/lib/utils";
import { useQuietThreadShell } from "~/state/entities";
import { useLinkedThreadOpener } from "~/state/linkedThreadView";

import { BotAvatar } from "../BotAvatar";
import { botAvatarProviderFromServerProvider } from "../botDisplay";
import { useBotAvatarUrl } from "../useBotAvatarUrl";
import { AgentElapsed } from "./AgentElapsed";
import {
  appendSpinePathCommands,
  BRAID_TRUNK_STRANDS,
  buildBranchSegmentCommands,
  computeBraidDensityScale,
  deriveDispatchMetrics,
  deriveWorkerWaveSpec,
  GEMINI_PRISM_CSS,
  GEMINI_PRISM_STOPS,
  resolveFlowBranchStatus,
  resolveFlowPaletteForIdentity,
  resolveFlowTimelineDispatches,
  resolveWorkerFlowPalettes,
  shouldBranchStayOpen,
  targetTrunkOpacities,
  type BraidWaveSpec,
  type FlowBranchStatus,
  type FlowStrandPalette,
} from "./subagentsFlowPalette";
import { resolveCollaboratorModelDisplay } from "./threadSubagentsPanel.logic";

const SVG_NS = "http://www.w3.org/2000/svg";
const DEFAULT_STAGE_WIDTH = 360;
const MIN_STAGE_HEIGHT = 220;

function formatFlowElapsedMs(elapsedMs: number | null, resolve: MessageResolver): string | null {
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

function createSvgEl<K extends keyof SVGElementTagNameMap>(
  doc: Document,
  tag: K,
  attrs?: Readonly<Record<string, string>>,
): SVGElementTagNameMap[K] {
  const el = doc.createElementNS(SVG_NS, tag);
  if (attrs !== undefined) {
    for (const [key, value] of Object.entries(attrs)) {
      el.setAttribute(key, value);
    }
  }
  return el;
}

function FlowBotAvatar(props: {
  readonly environmentId: EnvironmentId;
  readonly identity: CollaborationFlowDispatch["identity"];
  readonly provider: ServerProvider | undefined;
  readonly palette: FlowStrandPalette;
  readonly status: FlowBranchStatus;
  readonly sizeClassName: string;
}) {
  const { identity, provider, palette, status } = props;
  const rawAvatarUrl = identity.avatarUrl?.trim() || null;
  const { url: resolvedAvatarUrl } = useBotAvatarUrl(props.environmentId, rawAvatarUrl);
  const imageSrc =
    resolvedAvatarUrl ??
    (identity.avatarPresetId ? BOT_AVATAR_PRESET_URLS[identity.avatarPresetId] : null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const showImage = imageSrc !== null && failedSrc !== imageSrc;

  const isDone = status === "done";
  const ringStyle: CSSProperties | undefined =
    palette.kind === "prism"
      ? { background: GEMINI_PRISM_CSS }
      : palette.kind === "mono"
        ? { background: "var(--foreground)" }
        : !isDone
          ? {
              background:
                status === "attention"
                  ? "var(--warning)"
                  : status === "failed"
                    ? "var(--destructive)"
                    : palette.color,
            }
          : undefined;

  const providerFallback =
    provider !== undefined
      ? botAvatarProviderFromServerProvider(provider)
      : identity.driverKind !== null
        ? { driverKind: identity.driverKind, displayName: identity.label }
        : null;

  return (
    <span
      data-flow-bot-avatar="true"
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center rounded-full p-0.5 transition-[opacity,filter] duration-150 motion-reduce:transition-none",
        props.sizeClassName,
        ringStyle === undefined && "bg-border/85",
        isDone &&
          "opacity-80 saturate-90 group-hover/flow-item:opacity-100 group-hover/flow-item:saturate-100 group-data-[focused=true]/flow-item:opacity-100 group-data-[focused=true]/flow-item:saturate-100 group-data-[same-worker=true]/flow-item:opacity-100 group-data-[same-worker=true]/flow-item:saturate-100",
      )}
      style={ringStyle}
    >
      {showImage ? (
        <img
          src={imageSrc}
          alt=""
          aria-hidden="true"
          decoding="async"
          draggable={false}
          onError={() => setFailedSrc(imageSrc)}
          className="size-full rounded-full bg-card object-cover"
        />
      ) : (
        <BotAvatar
          environmentId={props.environmentId}
          presetId={identity.avatarPresetId ?? null}
          customAvatarUrl={rawAvatarUrl}
          badgeText={identity.badgeText ?? null}
          accentColor={identity.accentColor ?? null}
          provider={providerFallback}
          size="xs"
          className="size-full bg-card"
        />
      )}
    </span>
  );
}

interface DispatchEngineEntry {
  readonly id: string;
  readonly workerKey: string;
  readonly status: FlowBranchStatus;
  readonly isRemote: boolean;
  readonly reach: number;
  readonly restSpan: number;
  readonly gapBefore: number;
  span: number;
  reachExtra: number;
  padAfter: number;
  openFactor: number;
  swayDamp: number;
  grow: number;
  el: HTMLElement | null;
  captionEl: HTMLElement | null;
}

interface WorkerStrandDom {
  readonly workerKey: string;
  readonly palette: FlowStrandPalette;
  readonly wave: BraidWaveSpec;
  readonly isRemote: boolean;
  readonly group: SVGGElement;
  readonly glowPath: SVGPathElement;
  readonly basePath: SVGPathElement;
  readonly innerPath: SVGPathElement | null;
  readonly haloPath: SVGPathElement | null;
  readonly corePath: SVGPathElement | null;
  readonly dotsGroup: SVGGElement;
  readonly dotEntries: Array<{
    readonly pulse: SVGCircleElement | null;
    readonly dot: SVGCircleElement;
  }>;
}

interface TrunkStrandDom {
  readonly spec: (typeof BRAID_TRUNK_STRANDS)[number];
  readonly path: SVGPathElement;
  readonly shimmerPath: SVGPathElement | null;
}

interface BraidSnapshot {
  readonly dispatches: ReadonlyArray<{
    readonly id: string;
    readonly workerKey: string;
    readonly status: FlowBranchStatus;
    readonly isRemote: boolean;
  }>;
  readonly palettes: ReadonlyMap<string, FlowStrandPalette>;
  readonly keySignature: string;
}

interface EngineState {
  snapshot: BraidSnapshot;
  stageWidth: number;
  lastObservedWidth: number;
  hoveredId: string | null;
  focusedId: string | null;
  isStageHovered: boolean;
  reducedMotion: boolean;
  visible: boolean;
  rafId: number | null;
  startTime: number;
  trunkOpacities: number[];
  entries: DispatchEngineEntry[];
  workerOrder: string[];
  workerStrands: Map<string, WorkerStrandDom>;
  trunkDoms: TrunkStrandDom[];
  maskRect: SVGRectElement | null;
  prismGrad: SVGLinearGradientElement | null;
  trunkBackG: SVGGElement | null;
  trunkFrontG: SVGGElement | null;
  strandsPassiveG: SVGGElement | null;
  strandsActiveG: SVGGElement | null;
  dotsG: SVGGElement | null;
  structureKey: string;
  builtWidth: number;
}

function createInitialEngineState(snapshot: BraidSnapshot): EngineState {
  return {
    snapshot,
    stageWidth: DEFAULT_STAGE_WIDTH,
    lastObservedWidth: DEFAULT_STAGE_WIDTH,
    hoveredId: null,
    focusedId: null,
    isStageHovered: false,
    reducedMotion: false,
    visible: true,
    rafId: null,
    startTime: 0,
    trunkOpacities: [0.54, 0.38, 0.36, 0.33, 0.3],
    entries: [],
    workerOrder: [],
    workerStrands: new Map(),
    trunkDoms: [],
    maskRect: null,
    prismGrad: null,
    trunkBackG: null,
    trunkFrontG: null,
    strandsPassiveG: null,
    strandsActiveG: null,
    dotsG: null,
    structureKey: "",
    builtWidth: -1,
  };
}

function buildEngineSvgDefs(
  doc: Document,
  svg: SVGSVGElement,
  uid: string,
  state: EngineState,
): void {
  svg.replaceChildren();
  const defs = createSvgEl(doc, "defs");

  const dissolve = createSvgEl(doc, "linearGradient", {
    id: `${uid}-dissolve`,
    x1: "0",
    y1: "0",
    x2: "0",
    y2: "1",
  });
  dissolve.append(
    createSvgEl(doc, "stop", { offset: "0%", "stop-color": "white", "stop-opacity": "1" }),
    createSvgEl(doc, "stop", { offset: "90%", "stop-color": "white", "stop-opacity": "1" }),
    createSvgEl(doc, "stop", { offset: "100%", "stop-color": "white", "stop-opacity": "0" }),
  );

  const mask = createSvgEl(doc, "mask", { id: `${uid}-mask` });
  const maskRect = createSvgEl(doc, "rect", {
    x: "0",
    y: "0",
    width: String(DEFAULT_STAGE_WIDTH),
    height: String(MIN_STAGE_HEIGHT),
    fill: `url(#${uid}-dissolve)`,
  });
  mask.append(maskRect);

  const prismGrad = createSvgEl(doc, "linearGradient", {
    id: `${uid}-prism`,
    gradientUnits: "userSpaceOnUse",
    x1: "20",
    y1: "0",
    x2: "115",
    y2: "260",
    spreadMethod: "repeat",
  });
  for (const stop of GEMINI_PRISM_STOPS) {
    prismGrad.append(createSvgEl(doc, "stop", { offset: stop.offset, "stop-color": stop.color }));
  }

  defs.append(dissolve, mask, prismGrad);

  const strandsRoot = createSvgEl(doc, "g", { mask: `url(#${uid}-mask)` });
  const trunkBackG = createSvgEl(doc, "g", { "data-layer": "trunk-back" });
  const strandsPassiveG = createSvgEl(doc, "g", { "data-layer": "strands-passive" });
  const strandsActiveG = createSvgEl(doc, "g", { "data-layer": "strands-active" });
  const trunkFrontG = createSvgEl(doc, "g", { "data-layer": "trunk-front" });
  strandsRoot.append(trunkBackG, strandsPassiveG, strandsActiveG, trunkFrontG);

  const dotsG = createSvgEl(doc, "g", { "data-layer": "dots" });
  svg.append(defs, strandsRoot, dotsG);

  const trunkDoms: TrunkStrandDom[] = BRAID_TRUNK_STRANDS.map((spec) => {
    const strokeRef =
      spec.tone === "core" || spec.tone === "tint"
        ? `url(#${uid}-prism)`
        : "var(--muted-foreground)";
    const path = createSvgEl(doc, "path", {
      fill: "none",
      stroke: strokeRef,
      "stroke-width": String(spec.baseWidth),
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    });
    const shimmerPath =
      spec.tone === "core"
        ? createSvgEl(doc, "path", {
            pathLength: "1000",
            fill: "none",
            stroke: `url(#${uid}-prism)`,
            "stroke-width": "2.6",
            "stroke-linecap": "round",
            "stroke-dasharray": "84 416",
            class: "strand-flow-core",
          })
        : null;
    const targetG = spec.layer === "front" ? trunkFrontG : trunkBackG;
    targetG.append(path);
    if (shimmerPath !== null) targetG.append(shimmerPath);
    return { spec, path, shimmerPath };
  });

  state.maskRect = maskRect;
  state.prismGrad = prismGrad;
  state.trunkBackG = trunkBackG;
  state.trunkFrontG = trunkFrontG;
  state.strandsPassiveG = strandsPassiveG;
  state.strandsActiveG = strandsActiveG;
  state.dotsG = dotsG;
  state.trunkDoms = trunkDoms;
  state.workerStrands.clear();
  state.structureKey = "";
}

function syncEngineStructure(
  doc: Document,
  nodesLayer: HTMLElement,
  uid: string,
  state: EngineState,
): void {
  const { dispatches, palettes, keySignature } = state.snapshot;
  const widthBucket = state.stageWidth < 330 ? 0 : 1;
  const domChanged = state.structureKey !== keySignature;
  const widthChanged = state.builtWidth !== widthBucket;
  if (!domChanged && !widthChanged) {
    return;
  }

  const prevById = new Map(state.entries.map((entry) => [entry.id, entry]));
  const itemById = new Map<string, HTMLElement>();
  for (const child of nodesLayer.children) {
    if (isElementOfAnyWindow(child)) {
      const dispatchId = child.getAttribute("data-flow-dispatch");
      if (dispatchId !== null) itemById.set(dispatchId, child as HTMLElement);
    }
  }

  state.entries = dispatches.map((dispatch, index) => {
    const metrics = deriveDispatchMetrics(dispatch, index, dispatches.length, state.stageWidth);
    const prev = prevById.get(dispatch.id);
    const el = itemById.get(dispatch.id) ?? null;
    const captionEl = el?.querySelector<HTMLElement>("[data-flow-caption]") ?? null;
    const isOpen = dispatch.status === "working" || dispatch.status === "attention";
    if (prev !== undefined) {
      return {
        ...prev,
        workerKey: dispatch.workerKey,
        status: dispatch.status,
        isRemote: dispatch.isRemote,
        reach: metrics.reach,
        restSpan: metrics.restSpan,
        gapBefore: metrics.gapBefore,
        el,
        captionEl,
      };
    }
    return {
      id: dispatch.id,
      workerKey: dispatch.workerKey,
      status: dispatch.status,
      isRemote: dispatch.isRemote,
      reach: metrics.reach,
      restSpan: metrics.restSpan,
      gapBefore: metrics.gapBefore,
      span: metrics.restSpan,
      reachExtra: 0,
      padAfter: 0,
      openFactor: isOpen ? 1 : 0,
      swayDamp: state.reducedMotion ? 0 : 1,
      grow: 1,
      el,
      captionEl,
    };
  });

  if (
    !domChanged ||
    state.strandsPassiveG === null ||
    state.strandsActiveG === null ||
    state.dotsG === null
  ) {
    state.builtWidth = widthBucket;
    return;
  }

  state.strandsPassiveG.replaceChildren();
  state.strandsActiveG.replaceChildren();
  state.dotsG.replaceChildren();
  state.workerStrands.clear();

  const seenWorkers: string[] = [];
  const entriesByWorker = new Map<string, DispatchEngineEntry[]>();
  for (const entry of state.entries) {
    let bucket = entriesByWorker.get(entry.workerKey);
    if (bucket === undefined) {
      bucket = [];
      entriesByWorker.set(entry.workerKey, bucket);
      seenWorkers.push(entry.workerKey);
    }
    bucket.push(entry);
  }
  state.workerOrder = seenWorkers;

  for (let wi = 0; wi < seenWorkers.length; wi += 1) {
    const workerKey = seenWorkers[wi]!;
    const workerEntries = entriesByWorker.get(workerKey)!;
    const palette = palettes.get(workerKey) ?? {
      kind: "solid" as const,
      color: "#6C7A89",
      presetId: null,
      tier: "fallback" as const,
    };
    const isRemote = workerEntries.some((entry) => entry.isRemote);
    const wave = deriveWorkerWaveSpec(workerKey, wi);
    const isMono = palette.kind === "mono";
    const isPrism = palette.kind === "prism";
    const dashAttr = isRemote ? "4.5 3.5" : undefined;

    const group = createSvgEl(doc, "g", {
      "data-flow-strand": workerKey,
      ...(isRemote ? { "data-flow-remote": "true" } : {}),
    });
    const glowPath = createSvgEl(doc, "path", {
      fill: "none",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    });
    const basePath = createSvgEl(doc, "path", {
      fill: "none",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      ...(dashAttr !== undefined ? { "stroke-dasharray": dashAttr } : {}),
    });
    const innerPath = isMono
      ? createSvgEl(doc, "path", {
          fill: "none",
          stroke: "var(--card)",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          ...(dashAttr !== undefined ? { "stroke-dasharray": dashAttr } : {}),
        })
      : null;
    const haloPath = isMono
      ? null
      : createSvgEl(doc, "path", {
          pathLength: "1000",
          fill: "none",
          "stroke-linecap": "round",
          "stroke-dasharray": "94 406",
          class: "strand-flow-halo",
        });
    const corePath = createSvgEl(doc, "path", {
      pathLength: "1000",
      fill: "none",
      stroke: isMono ? "var(--foreground)" : "#ffffff",
      "stroke-linecap": "round",
      "stroke-dasharray": isMono ? "46 454" : "48 452",
      class: "strand-flow-core",
    });

    group.append(glowPath, basePath);
    if (innerPath !== null) group.append(innerPath);
    if (haloPath !== null) group.append(haloPath);
    group.append(corePath);
    state.strandsPassiveG.append(group);

    const dotsGroup = createSvgEl(doc, "g", { "data-flow-dots": workerKey });
    const dotStrokeCol = isPrism ? `url(#${uid}-prism)` : palette.color;
    const dotEntries = workerEntries.map((entry) => {
      const pulse =
        entry.status === "working" || entry.status === "attention"
          ? createSvgEl(doc, "circle", {
              fill: entry.status === "attention" ? "none" : dotStrokeCol,
              ...(entry.status === "attention"
                ? { stroke: "var(--warning)", "stroke-width": "1.25" }
                : {}),
            })
          : null;
      const dot = createSvgEl(doc, "circle");
      if (pulse !== null) dotsGroup.append(pulse);
      dotsGroup.append(dot);
      return { pulse, dot };
    });
    state.dotsG.append(dotsGroup);

    state.workerStrands.set(workerKey, {
      workerKey,
      palette,
      wave,
      isRemote,
      group,
      glowPath,
      basePath,
      innerPath,
      haloPath,
      corePath,
      dotsGroup,
      dotEntries,
    });
  }

  state.structureKey = keySignature;
  state.builtWidth = widthBucket;
}

function renderEngineFrame(
  stage: HTMLElement,
  svg: SVGSVGElement,
  uid: string,
  state: EngineState,
  t: number,
  staticMode: boolean,
): void {
  const { entries, workerOrder, workerStrands, trunkDoms } = state;
  const activeId = state.hoveredId ?? state.focusedId;
  const focusEntry = activeId !== null ? (entries.find((e) => e.id === activeId) ?? null) : null;
  const tracedWorkerKey = focusEntry !== null ? focusEntry.workerKey : null;
  const densityScale = computeBraidDensityScale(entries.length);
  const stageWidth = Math.max(240, state.stageWidth);

  let cursorY = 16;
  const geom: Array<{
    entry: DispatchEngineEntry;
    startY: number;
    endY: number;
    baseMidY: number;
    anchorY: number;
    apexX: number;
    swayX: number;
    swayY: number;
    dotX: number;
    dotY: number;
  }> = [];

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    const span = entry.span * entry.grow;
    const prev = i > 0 ? entries[i - 1]! : null;
    const focusCushion = prev !== null ? prev.padAfter : 0;
    const effectiveGap = entry.gapBefore + focusCushion;
    const startY = Math.max(12, cursorY + effectiveGap);
    const endY = startY + span;
    const baseMidY = startY + span * 0.5;
    const wave = workerStrands.get(entry.workerKey)?.wave ?? BRAID_TRUNK_STRANDS[0]!;
    const wavePhase = t * 0.00115 - baseMidY * 0.011 + wave.phase * 0.55;
    const swayDamp = staticMode ? 0 : entry.swayDamp;
    const swayX = Math.sin(wavePhase) * 5.2 * swayDamp * densityScale;
    const swayY = Math.cos(wavePhase * 0.85 + 0.6) * 2.2 * swayDamp * densityScale;
    const anchorY = baseMidY + swayY;
    const apexX = entry.reach + entry.reachExtra + swayX;
    geom.push({
      entry,
      startY,
      endY,
      baseMidY,
      anchorY,
      apexX,
      swayX,
      swayY,
      dotX: apexX,
      dotY: anchorY,
    });
    cursorY = endY + 4;
  }

  const totalH = Math.max(MIN_STAGE_HEIGHT, Math.ceil(cursorY + 48));
  stage.style.height = `${totalH}px`;
  svg.setAttribute("viewBox", `0 0 ${stageWidth} ${totalH}`);
  svg.setAttribute("height", String(totalH));
  if (state.maskRect !== null) {
    state.maskRect.setAttribute("width", String(stageWidth));
    state.maskRect.setAttribute("height", String(totalH));
  }
  if (state.prismGrad !== null) {
    const gradShift = staticMode ? 0 : (t * 0.018) % 240;
    state.prismGrad.setAttribute("y1", (-gradShift).toFixed(1));
    state.prismGrad.setAttribute("y2", (260 - gradShift).toFixed(1));
  }

  const trunkDimFactor = tracedWorkerKey !== null ? 0.62 : 1;
  for (let ti = 0; ti < trunkDoms.length; ti += 1) {
    const dom = trunkDoms[ti]!;
    const op = (state.trunkOpacities[ti] ?? 0) * trunkDimFactor;
    if (op < 0.015) {
      dom.path.setAttribute("stroke-opacity", "0");
      if (dom.shimmerPath !== null) dom.shimmerPath.setAttribute("stroke-opacity", "0");
      continue;
    }
    const cmds: string[] = [];
    appendSpinePathCommands(cmds, dom.spec, 0, totalH, t, true, densityScale);
    const d = cmds.join(" ");
    const actualOp = dom.spec.tone === "tint" ? op * 0.72 : op;
    dom.path.setAttribute("d", d);
    dom.path.setAttribute("stroke-opacity", actualOp.toFixed(3));
    if (dom.shimmerPath !== null) {
      const showTrunkShimmer = !staticMode && workerOrder.length <= 2 && tracedWorkerKey === null;
      if (showTrunkShimmer) {
        const offset = (1000 - ((t * 0.14 + 210) % 1000)).toFixed(1);
        dom.shimmerPath.setAttribute("d", d);
        dom.shimmerPath.setAttribute("stroke-dashoffset", offset);
        dom.shimmerPath.setAttribute("stroke-opacity", (op * 0.48).toFixed(3));
      } else {
        dom.shimmerPath.setAttribute("stroke-opacity", "0");
      }
    }
  }

  const geomByWorker = new Map<string, typeof geom>();
  for (const g of geom) {
    let bucket = geomByWorker.get(g.entry.workerKey);
    if (bucket === undefined) {
      bucket = [];
      geomByWorker.set(g.entry.workerKey, bucket);
    }
    bucket.push(g);
  }

  for (const workerKey of workerOrder) {
    const strand = workerStrands.get(workerKey);
    const workerGeoms = geomByWorker.get(workerKey);
    if (strand === undefined || workerGeoms === undefined || workerGeoms.length === 0) continue;

    workerGeoms.sort((a, b) => a.startY - b.startY);
    const hasWorking = workerGeoms.some((g) => g.entry.status === "working");
    const hasAttention = workerGeoms.some((g) => g.entry.status === "attention");
    const isTraced = tracedWorkerKey === workerKey;
    const isDimmed = tracedWorkerKey !== null && !isTraced;
    const hasFocusedNode = workerGeoms.some((g) => g.entry.id === activeId);

    const targetParent =
      isTraced || hasWorking || hasAttention ? state.strandsActiveG : state.strandsPassiveG;
    if (targetParent !== null && strand.group.parentNode !== targetParent) {
      targetParent.append(strand.group);
    }

    const cmds: string[] = [];
    let segStartY = 0;
    let lastWasOpen = false;
    for (let k = 0; k < workerGeoms.length; k += 1) {
      const g = workerGeoms[k]!;
      const isLastOfWorker = k === workerGeoms.length - 1;
      // Defensive continuity guard: earlier turns on the same worker always close into the spine.
      const open = shouldBranchStayOpen(isLastOfWorker, g.entry.status) ? g.entry.openFactor : 0;
      const clampedStart = Math.max(segStartY, g.startY);
      appendSpinePathCommands(cmds, strand.wave, segStartY, clampedStart, t, k === 0, densityScale);
      const { dotX, dotY } = buildBranchSegmentCommands({
        cmds,
        strand: strand.wave,
        startY: clampedStart,
        endY: g.endY,
        anchorY: g.anchorY,
        apexX: g.apexX,
        open,
        t,
        densityScale,
      });
      g.dotX = dotX;
      g.dotY = dotY;
      lastWasOpen = open > 0.55;
      segStartY = g.endY;
    }

    if (!lastWasOpen && totalH > segStartY + 2) {
      appendSpinePathCommands(cmds, strand.wave, segStartY, totalH, t, false, densityScale);
    }

    const fullD = cmds.join(" ");
    const isPrism = strand.palette.kind === "prism";
    const isMono = strand.palette.kind === "mono";
    const isAttentionOnly = hasAttention && !hasWorking;
    const strokeCol = isAttentionOnly
      ? "var(--warning)"
      : isPrism
        ? `url(#${uid}-prism)`
        : strand.palette.color;

    const sw = isTraced ? 2.35 : hasWorking || hasAttention ? 1.85 : 1.4;
    const opacity = isTraced
      ? 0.96
      : isDimmed
        ? 0.14
        : hasWorking || hasAttention
          ? 0.9
          : isMono
            ? 0.66
            : 0.48;

    const showShimmer = !staticMode && (hasWorking || isTraced) && !isDimmed;
    const flowSpeed = hasFocusedNode ? 0.34 : 0.22;
    const offset = (1000 - ((t * flowSpeed + strand.wave.phase * 150) % 1000)).toFixed(1);

    if (isMono) {
      const monoOuterStroke = isAttentionOnly ? "var(--warning)" : "var(--foreground)";
      const outerW = sw + 1.55;
      const innerW = Math.max(1.05, sw * 0.58);
      if (isTraced || hasWorking) {
        strand.glowPath.setAttribute("d", fullD);
        strand.glowPath.setAttribute("stroke", monoOuterStroke);
        strand.glowPath.setAttribute("stroke-width", (outerW + 3.2).toFixed(2));
        strand.glowPath.setAttribute("stroke-opacity", isTraced ? "0.11" : "0.065");
      } else {
        strand.glowPath.setAttribute("stroke-opacity", "0");
      }
      strand.basePath.setAttribute("d", fullD);
      strand.basePath.setAttribute("stroke", monoOuterStroke);
      strand.basePath.setAttribute("stroke-width", outerW.toFixed(2));
      strand.basePath.setAttribute("stroke-opacity", opacity.toFixed(3));
      if (strand.innerPath !== null) {
        strand.innerPath.setAttribute("d", fullD);
        strand.innerPath.setAttribute("stroke-width", innerW.toFixed(2));
        strand.innerPath.setAttribute("stroke-opacity", Math.min(1, opacity + 0.25).toFixed(3));
      }
      if (strand.corePath !== null) {
        strand.corePath.setAttribute("d", fullD);
        strand.corePath.setAttribute("stroke", monoOuterStroke);
        strand.corePath.setAttribute("stroke-width", (innerW + 0.8).toFixed(2));
        strand.corePath.setAttribute("stroke-dashoffset", offset);
        strand.corePath.setAttribute("stroke-opacity", showShimmer ? "0.72" : "0");
      }
    } else {
      if (isTraced || hasWorking) {
        strand.glowPath.setAttribute("d", fullD);
        strand.glowPath.setAttribute("stroke", strokeCol);
        strand.glowPath.setAttribute("stroke-width", (sw + 4.4).toFixed(2));
        strand.glowPath.setAttribute(
          "stroke-opacity",
          isTraced ? "0.15" : isPrism ? "0.11" : "0.08",
        );
      } else {
        strand.glowPath.setAttribute("stroke-opacity", "0");
      }
      strand.basePath.setAttribute("d", fullD);
      strand.basePath.setAttribute("stroke", strokeCol);
      strand.basePath.setAttribute("stroke-width", sw.toFixed(2));
      strand.basePath.setAttribute("stroke-opacity", opacity.toFixed(3));
      if (strand.haloPath !== null) {
        strand.haloPath.setAttribute("d", fullD);
        strand.haloPath.setAttribute("stroke", strokeCol);
        strand.haloPath.setAttribute("stroke-width", (sw + 3.0).toFixed(2));
        strand.haloPath.setAttribute("stroke-dashoffset", offset);
        strand.haloPath.setAttribute("stroke-opacity", showShimmer ? "0.38" : "0");
      }
      if (strand.corePath !== null) {
        strand.corePath.setAttribute("d", fullD);
        strand.corePath.setAttribute("stroke-width", Math.max(1.25, sw * 0.78).toFixed(2));
        strand.corePath.setAttribute("stroke-dashoffset", offset);
        strand.corePath.setAttribute("stroke-opacity", showShimmer ? "0.86" : "0");
      }
    }

    const pulsePhase = staticMode ? 0.35 : (t * 0.00042 + strand.wave.phase * 0.25) % 1;
    const pulseR = (3.4 + pulsePhase * 5.6).toFixed(1);
    const pulseOp = (1 - pulsePhase) * 0.42;
    const dotStrokeCol = isPrism ? `url(#${uid}-prism)` : strand.palette.color;

    for (let k = 0; k < workerGeoms.length; k += 1) {
      const g = workerGeoms[k]!;
      const dotDom = strand.dotEntries[k];
      if (dotDom === undefined) continue;
      const isFocused = activeId === g.entry.id;
      const dotOpacity = isTraced ? 1 : isDimmed ? 0.2 : 0.94;
      const cx = g.dotX.toFixed(1);
      const cy = g.dotY.toFixed(1);

      if (g.entry.status === "working") {
        if (dotDom.pulse !== null) {
          dotDom.pulse.setAttribute("cx", cx);
          dotDom.pulse.setAttribute("cy", cy);
          dotDom.pulse.setAttribute("r", pulseR);
          dotDom.pulse.setAttribute("opacity", (pulseOp * dotOpacity).toFixed(2));
        }
        dotDom.dot.setAttribute("cx", cx);
        dotDom.dot.setAttribute("cy", cy);
        dotDom.dot.setAttribute("r", isFocused ? "4.3" : isMono ? "3.5" : "3.4");
        dotDom.dot.setAttribute("fill", isMono ? "var(--card)" : dotStrokeCol);
        dotDom.dot.setAttribute("stroke", isMono ? "var(--foreground)" : "var(--card)");
        dotDom.dot.setAttribute("stroke-width", isMono ? "1.8" : "1.5");
        dotDom.dot.setAttribute("opacity", dotOpacity.toFixed(2));
      } else if (g.entry.status === "attention") {
        if (dotDom.pulse !== null) {
          dotDom.pulse.setAttribute("cx", cx);
          dotDom.pulse.setAttribute("cy", cy);
          dotDom.pulse.setAttribute("r", "5.4");
          dotDom.pulse.setAttribute("opacity", (dotOpacity * 0.62).toFixed(2));
        }
        dotDom.dot.setAttribute("cx", cx);
        dotDom.dot.setAttribute("cy", cy);
        dotDom.dot.setAttribute("r", "3.2");
        dotDom.dot.setAttribute("fill", "var(--warning)");
        dotDom.dot.setAttribute("stroke", "var(--card)");
        dotDom.dot.setAttribute("stroke-width", "1.3");
        dotDom.dot.setAttribute("opacity", dotOpacity.toFixed(2));
      } else if (g.entry.status === "failed") {
        dotDom.dot.setAttribute("cx", cx);
        dotDom.dot.setAttribute("cy", cy);
        dotDom.dot.setAttribute("r", isFocused ? "4.0" : "3.0");
        dotDom.dot.setAttribute("fill", "var(--destructive)");
        dotDom.dot.setAttribute("stroke", "var(--card)");
        dotDom.dot.setAttribute("stroke-width", "1.4");
        dotDom.dot.setAttribute("opacity", (isTraced ? 0.98 : isDimmed ? 0.2 : 0.9).toFixed(2));
      } else {
        dotDom.dot.setAttribute("cx", cx);
        dotDom.dot.setAttribute("cy", cy);
        dotDom.dot.setAttribute("r", isFocused ? "3.8" : "2.6");
        dotDom.dot.setAttribute("fill", "var(--card)");
        dotDom.dot.setAttribute("stroke", dotStrokeCol);
        dotDom.dot.setAttribute("stroke-width", isFocused ? "2" : "1.55");
        dotDom.dot.setAttribute("opacity", (isTraced ? 0.98 : isDimmed ? 0.18 : 0.78).toFixed(2));
      }
    }
  }

  for (const g of geom) {
    const el = g.entry.el;
    if (el === null) continue;
    const isFocused = activeId === g.entry.id;
    const isSameWorker = tracedWorkerKey === g.entry.workerKey;
    const isDimmed = tracedWorkerKey !== null && !isSameWorker;
    const baseLeft = g.entry.reach + g.entry.reachExtra + 12;
    const maxW = Math.max(120, stageWidth - baseLeft - 10);
    // Keep the interactive hit box steady on baseMidY/baseLeft while the inner caption sways visually.
    el.style.top = `${g.baseMidY.toFixed(1)}px`;
    el.style.left = `${baseLeft.toFixed(1)}px`;
    el.style.maxWidth = `${Math.round(maxW)}px`;
    if (g.entry.captionEl !== null) {
      g.entry.captionEl.style.transform = `translate3d(${g.swayX.toFixed(2)}px, ${g.swayY.toFixed(2)}px, 0)`;
    }
    el.dataset.focused = isFocused ? "true" : "false";
    el.dataset.dimmed = isDimmed ? "true" : "false";
    el.dataset.sameWorker =
      !isFocused && isSameWorker && tracedWorkerKey !== null ? "true" : "false";
  }
}

function snapEngineTargets(state: EngineState): void {
  const activeId = state.hoveredId ?? state.focusedId;
  const targets = targetTrunkOpacities(state.workerOrder.length);
  for (let i = 0; i < BRAID_TRUNK_STRANDS.length; i += 1) {
    state.trunkOpacities[i] = targets[i] ?? 0;
  }
  for (const entry of state.entries) {
    const isFocused = activeId === entry.id;
    entry.span = isFocused ? entry.restSpan + 14 : entry.restSpan;
    entry.reachExtra = isFocused ? 6 : 0;
    entry.padAfter = isFocused ? 34 : 0;
    entry.openFactor = entry.status === "working" || entry.status === "attention" ? 1 : 0;
    entry.swayDamp = 0;
    entry.grow = 1;
  }
}

function hasActiveDispatches(state: EngineState): boolean {
  return state.entries.some((entry) => entry.status === "working" || entry.status === "attention");
}

function stepEngineTargets(state: EngineState): boolean {
  const activeId = state.hoveredId ?? state.focusedId;
  const targets = targetTrunkOpacities(state.workerOrder.length);
  let moving = false;

  for (let i = 0; i < BRAID_TRUNK_STRANDS.length; i += 1) {
    const current = state.trunkOpacities[i] ?? 0;
    const target = targets[i] ?? 0;
    const delta = target - current;
    if (Math.abs(delta) > 0.002) {
      state.trunkOpacities[i] = current + delta * 0.14;
      moving = true;
    } else {
      state.trunkOpacities[i] = target;
    }
  }

  for (const entry of state.entries) {
    const isFocused = activeId === entry.id;
    const targetSpan = isFocused ? entry.restSpan + 14 : entry.restSpan;
    const targetReachExtra = isFocused ? 6 : 0;
    const targetPadAfter = isFocused ? 34 : 0;
    const targetOpen = entry.status === "working" || entry.status === "attention" ? 1 : 0;
    const targetDamp = isFocused ? 0 : 1;

    const spanDelta = targetSpan - entry.span;
    if (Math.abs(spanDelta) > 0.05) {
      entry.span += spanDelta * 0.2;
      moving = true;
    } else {
      entry.span = targetSpan;
    }

    const reachDelta = targetReachExtra - entry.reachExtra;
    if (Math.abs(reachDelta) > 0.05) {
      entry.reachExtra += reachDelta * 0.2;
      moving = true;
    } else {
      entry.reachExtra = targetReachExtra;
    }

    const padDelta = targetPadAfter - entry.padAfter;
    if (Math.abs(padDelta) > 0.05) {
      entry.padAfter += padDelta * 0.2;
      moving = true;
    } else {
      entry.padAfter = targetPadAfter;
    }

    const openDelta = targetOpen - entry.openFactor;
    if (Math.abs(openDelta) > 0.005) {
      entry.openFactor += openDelta * 0.14;
      moving = true;
    } else {
      entry.openFactor = targetOpen;
    }

    const dampDelta = targetDamp - entry.swayDamp;
    if (Math.abs(dampDelta) > 0.005) {
      entry.swayDamp += dampDelta * 0.16;
      moving = true;
    } else {
      entry.swayDamp = targetDamp;
    }

    const growDelta = 1 - entry.grow;
    if (Math.abs(growDelta) > 0.005) {
      entry.grow += growDelta * 0.18;
      moving = true;
    } else {
      entry.grow = 1;
    }
  }

  return moving;
}

function FlowDispatchItem(props: {
  readonly dispatch: CollaborationFlowDispatch;
  readonly palette: FlowStrandPalette;
  readonly branchStatus: FlowBranchStatus;
  readonly threadRef: ScopedThreadRef;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly providersByEnvironment?:
    | ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>
    | undefined;
  readonly remoteTitlesByKey: ReadonlyMap<string, string>;
  readonly openSurfaceIds: ReadonlySet<string>;
  readonly onOpenSideThread: (threadId: ThreadId, intent: SideThreadOpenIntent) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const trigger = useSideThreadTrigger();
  const { dispatch, palette, branchStatus } = props;
  const remoteChild = dispatch.childThreadId === null ? dispatch.remote : null;
  const remoteRef = remoteChild
    ? scopeThreadRef(remoteChild.environmentId, remoteChild.threadId)
    : null;
  const remoteShell = useQuietThreadShell(remoteRef);
  const fallbackLabel = dispatch.title || dispatch.identity.label;
  const remoteTitle =
    remoteShell?.title?.trim() ||
    (remoteRef !== null
      ? props.remoteTitlesByKey.get(scopedThreadKey(remoteRef))?.trim()
      : undefined) ||
    fallbackLabel;
  const displayTitle = remoteChild !== null ? remoteTitle : fallbackLabel;
  const remoteOpener = useLinkedThreadOpener(
    props.threadRef,
    remoteChild ?? undefined,
    remoteTitle,
  );
  const clickable = dispatch.childThreadId !== null || remoteOpener !== null;
  const isBot = dispatch.identity.isBot || hasCollaboratorBotIdentity(dispatch.identity);
  const effectiveProviders =
    remoteChild !== null
      ? props.providersByEnvironment?.get(remoteChild.environmentId)
      : props.providers;
  const provider =
    dispatch.identity.providerInstanceId !== null
      ? effectiveProviders?.find(
          (entry) => entry.instanceId === dispatch.identity.providerInstanceId,
        )
      : undefined;
  const { modelLabel, effort } = resolveCollaboratorModelDisplay(
    dispatch.identity,
    effectiveProviders,
  );
  const modelText =
    modelLabel !== null && effort !== null ? `${modelLabel} · ${effort}` : (modelLabel ?? effort);
  const identityLabel = isBot ? dispatch.identity.label : (modelLabel ?? dispatch.identity.label);
  const elapsedLabel = formatFlowElapsedMs(dispatch.elapsedMs, m);
  const isLive = branchStatus === "working" || branchStatus === "attention";
  const isDone = branchStatus === "done";
  const isOpen =
    (dispatch.childThreadId !== null &&
      props.openSurfaceIds.has(`thread:${dispatch.childThreadId}`)) ||
    (remoteChild !== null &&
      props.openSurfaceIds.has(
        `linked-thread:${remoteChild.environmentId}:${remoteChild.threadId}`,
      ));

  const openThisDispatch = (intent: SideThreadOpenIntent) => {
    if (dispatch.childThreadId !== null) {
      props.onOpenSideThread(dispatch.childThreadId, intent);
    } else if (remoteOpener !== null) {
      remoteOpener.open(intent);
    }
  };
  const triggerProps = clickable
    ? trigger(
        openThisDispatch,
        remoteOpener !== null ? { panel: remoteOpener.mode === "linked" } : undefined,
      )
    : null;
  const interactive = triggerProps?.onClick !== undefined;

  const swatchStyle: CSSProperties | undefined =
    palette.kind === "prism"
      ? { background: GEMINI_PRISM_CSS }
      : palette.kind === "solid"
        ? { background: palette.color }
        : undefined;

  const statusNode =
    branchStatus === "working" ? (
      <>
        <span aria-hidden="true" className="opacity-45">
          ·
        </span>
        <span className="text-3xs font-medium text-info">
          <T>Working</T>
        </span>
      </>
    ) : branchStatus === "attention" ? (
      <>
        <span aria-hidden="true" className="opacity-45">
          ·
        </span>
        <span className="text-3xs font-medium text-warning">
          <T>Needs attention</T>
        </span>
      </>
    ) : branchStatus === "failed" ? (
      <>
        <span aria-hidden="true" className="opacity-45">
          ·
        </span>
        <span className="text-3xs font-medium text-destructive">
          <T>Failed</T>
        </span>
      </>
    ) : elapsedLabel !== null ? (
      <>
        <span aria-hidden="true" className="opacity-45">
          ·
        </span>
        <span className="font-mono text-3xs tabular-nums">{elapsedLabel}</span>
      </>
    ) : null;

  const jumpCue = gt({ context: "link cue to open a worker thread" })`Open thread ↗`;

  return (
    <div
      data-flow-dispatch={dispatch.id}
      data-flow-worker={dispatch.workerKey}
      data-flow-status={branchStatus}
      data-flow-bot={isBot ? "true" : "false"}
      data-flow-remote={dispatch.isRemote ? "true" : undefined}
      data-selected={isOpen ? "true" : "false"}
      role={interactive ? "button" : undefined}
      tabIndex={interactive ? 0 : undefined}
      aria-label={interactive ? gt`Open ${{ label: displayTitle }}` : displayTitle}
      onClick={triggerProps?.onClick}
      onMouseDown={triggerProps?.onMouseDown}
      onAuxClick={triggerProps?.onAuxClick}
      onContextMenu={triggerProps?.onContextMenu}
      onKeyDown={
        interactive
          ? (event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                openThisDispatch(sideThreadOpenIntentOf(event, isMacPlatform(navigator.platform)));
              }
            }
          : undefined
      }
      className={cn(
        "group/flow-item pointer-events-auto absolute -translate-y-1/2 rounded-lg outline-none transition-opacity duration-150 motion-reduce:transition-none",
        interactive ? "cursor-pointer" : "cursor-default",
        "hover:z-10 focus-visible:z-10 data-[focused=true]:z-10 data-[focused=true]:opacity-100",
        "data-[dimmed=true]:opacity-25 data-[same-worker=true]:opacity-95",
      )}
    >
      <div
        data-flow-caption="true"
        className={cn(
          "rounded-lg py-1 pr-2.5 pl-1.5 transition-[background-color,box-shadow] duration-150 will-change-transform motion-reduce:transition-none",
          "group-hover/flow-item:bg-muted/60 group-hover/flow-item:shadow-xs group-focus-visible/flow-item:bg-muted/60 group-focus-visible/flow-item:ring-1 group-focus-visible/flow-item:ring-inset group-focus-visible/flow-item:ring-ring",
          "group-data-[focused=true]/flow-item:bg-muted/60 group-data-[focused=true]/flow-item:shadow-xs",
        )}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          {isBot ? (
            <FlowBotAvatar
              environmentId={remoteChild?.environmentId ?? props.threadRef.environmentId}
              identity={dispatch.identity}
              provider={provider}
              palette={palette}
              status={branchStatus}
              sizeClassName="size-5"
            />
          ) : null}
          <div
            className={cn(
              "min-w-0 flex-1 truncate text-xs leading-snug tracking-tight",
              isDone ? "font-normal text-foreground/80" : "font-medium text-foreground",
              "group-data-[focused=true]/flow-item:whitespace-normal group-data-[focused=true]/flow-item:font-semibold group-data-[focused=true]/flow-item:text-foreground",
            )}
          >
            {displayTitle}
          </div>
        </div>

        <div
          className={cn(
            "mt-0.5 inline-flex max-w-full items-center gap-1 text-3xs text-muted-foreground",
            isBot && "pl-6.5",
          )}
        >
          {!isBot ? (
            <span
              aria-hidden="true"
              className={cn(
                "size-1.5 shrink-0 rounded-full",
                palette.kind === "mono" && "border-2 border-foreground bg-card",
              )}
              style={swatchStyle}
            />
          ) : null}
          <span className="min-w-0 truncate">{identityLabel}</span>
          {dispatch.totalWorkerTurns > 1 ? (
            <span className="shrink-0 font-mono text-3xs tabular-nums">
              #{dispatch.turnIndex}/{dispatch.totalWorkerTurns}
            </span>
          ) : null}
          {remoteChild !== null ? (
            <span className="shrink-0 truncate">
              {"· "}
              {gt`on ${{ label: remoteChild.label }}`}
            </span>
          ) : null}
          {statusNode}
        </div>

        <div
          className={cn(
            "mt-0 max-h-0 overflow-hidden opacity-0 transition-[max-height,opacity,margin-top] duration-200 ease-out motion-reduce:transition-none",
            isBot && "pl-6.5",
            "group-data-[focused=true]/flow-item:mt-1.5 group-data-[focused=true]/flow-item:max-h-28 group-data-[focused=true]/flow-item:opacity-100",
          )}
        >
          {dispatch.summary ? (
            <p className="line-clamp-2 text-2xs leading-normal text-foreground/75">
              {dispatch.summary}
            </p>
          ) : null}
          <div className="mt-1 flex items-center justify-between gap-2 text-3xs text-muted-foreground">
            <span className="min-w-0 truncate tabular-nums">
              {modelText ?? dispatch.identity.label}
              {isLive && dispatch.startedAt !== null ? (
                <>
                  {" · "}
                  <AgentElapsed
                    agent={{
                      status: dispatch.status,
                      startedAt: dispatch.startedAt,
                      completedAt: null,
                    }}
                  />
                </>
              ) : elapsedLabel !== null ? (
                <>
                  {" · "}
                  {elapsedLabel}
                </>
              ) : null}
            </span>
            {interactive ? (
              <span className="shrink-0 font-medium text-primary">{jumpCue}</span>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

function BraidedFlowStage(props: {
  readonly dispatches: ReadonlyArray<CollaborationFlowDispatch>;
  readonly branchStatuses: ReadonlyArray<FlowBranchStatus>;
  readonly workerPalettes: ReadonlyMap<string, FlowStrandPalette>;
  readonly snapshot: BraidSnapshot;
  readonly threadRef: ScopedThreadRef;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly providersByEnvironment?:
    | ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>
    | undefined;
  readonly remoteTitlesByKey: ReadonlyMap<string, string>;
  readonly openSurfaceIds: ReadonlySet<string>;
  readonly onOpenSideThread: (threadId: ThreadId, intent: SideThreadOpenIntent) => void;
}) {
  const gt = useGT();
  const uid = useId().replaceAll(":", "");
  const ownerWindow = useOwnerWindow();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const nodesLayerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<EngineState | null>(null);
  const dispatchSnapshotRef = useRef<BraidSnapshot>(props.snapshot);
  const drawOnceRef = useRef<(() => void) | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes latest declarative snapshot into the imperative SVG/rAF engine
  useEffect(() => {
    dispatchSnapshotRef.current = props.snapshot;
    const engine = engineRef.current;
    if (engine !== null) {
      engine.snapshot = props.snapshot;
      drawOnceRef.current?.();
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- manages imperative SVG DOM, rAF loop, ResizeObserver, visibility, and reduced-motion listeners
  useEffect(() => {
    const stage = stageRef.current;
    const svg = svgRef.current;
    const nodesLayer = nodesLayerRef.current;
    if (stage === null || svg === null || nodesLayer === null) return;

    const ownerDoc = stage.ownerDocument;
    const state = createInitialEngineState(dispatchSnapshotRef.current);
    engineRef.current = state;

    const mq =
      typeof ownerWindow.matchMedia === "function"
        ? ownerWindow.matchMedia("(prefers-reduced-motion: reduce)")
        : null;
    state.reducedMotion = mq?.matches ?? false;
    state.visible = ownerDoc.visibilityState === "visible";
    state.stageWidth = stage.clientWidth || DEFAULT_STAGE_WIDTH;
    state.lastObservedWidth = Math.round(state.stageWidth);
    state.startTime = ownerWindow.performance.now();

    buildEngineSvgDefs(ownerDoc, svg, uid, state);
    syncEngineStructure(ownerDoc, nodesLayer, uid, state);

    const stopLoop = () => {
      if (state.rafId !== null) {
        ownerWindow.cancelAnimationFrame(state.rafId);
        state.rafId = null;
      }
    };

    const drawStatic = () => {
      syncEngineStructure(ownerDoc, nodesLayer, uid, state);
      snapEngineTargets(state);
      renderEngineFrame(stage, svg, uid, state, 0, true);
    };

    const needsContinuousMotion = () =>
      hasActiveDispatches(state) ||
      state.hoveredId !== null ||
      state.focusedId !== null ||
      state.isStageHovered;

    const tick = (now: number) => {
      state.rafId = null;
      if (state.reducedMotion || !state.visible) {
        drawStatic();
        return;
      }
      syncEngineStructure(ownerDoc, nodesLayer, uid, state);
      const hasPendingSpring = stepEngineTargets(state);
      if (!needsContinuousMotion() && !hasPendingSpring) {
        snapEngineTargets(state);
        renderEngineFrame(stage, svg, uid, state, 0, true);
        return;
      }
      renderEngineFrame(stage, svg, uid, state, now - state.startTime, false);
      state.rafId = ownerWindow.requestAnimationFrame(tick);
    };

    const syncMotion = () => {
      if (state.reducedMotion || !state.visible) {
        stopLoop();
        drawStatic();
      } else if (!needsContinuousMotion()) {
        syncEngineStructure(ownerDoc, nodesLayer, uid, state);
        const hasPendingSpring = stepEngineTargets(state);
        if (hasPendingSpring) {
          if (state.rafId === null) {
            state.rafId = ownerWindow.requestAnimationFrame(tick);
          }
        } else {
          stopLoop();
          snapEngineTargets(state);
          renderEngineFrame(stage, svg, uid, state, 0, true);
        }
      } else if (state.rafId === null) {
        state.rafId = ownerWindow.requestAnimationFrame(tick);
      }
    };

    drawOnceRef.current = () => {
      syncEngineStructure(ownerDoc, nodesLayer, uid, state);
      if (state.reducedMotion || !state.visible) {
        snapEngineTargets(state);
        renderEngineFrame(stage, svg, uid, state, 0, true);
      } else if (state.rafId === null) {
        state.rafId = ownerWindow.requestAnimationFrame(tick);
      }
    };

    const onVisibilityChange = () => {
      state.visible = ownerDoc.visibilityState === "visible";
      syncMotion();
    };
    const onReducedMotionChange = (event: MediaQueryListEvent) => {
      state.reducedMotion = event.matches;
      syncMotion();
    };
    const onPointerEnter = () => {
      if (!state.isStageHovered) {
        state.isStageHovered = true;
        drawOnceRef.current?.();
      }
    };
    const onMouseOver = (event: MouseEvent) => {
      state.isStageHovered = true;
      const target = event.target;
      const item = isElementOfAnyWindow(target) ? target.closest("[data-flow-dispatch]") : null;
      const id = item?.getAttribute("data-flow-dispatch") ?? null;
      if (id !== null && state.hoveredId !== id) {
        state.hoveredId = id;
        drawOnceRef.current?.();
      } else if (state.rafId === null && !state.reducedMotion && state.visible) {
        drawOnceRef.current?.();
      }
    };
    const onMouseLeave = () => {
      if (state.hoveredId !== null || state.isStageHovered) {
        state.hoveredId = null;
        state.isStageHovered = false;
        drawOnceRef.current?.();
      }
    };
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      const item = isElementOfAnyWindow(target) ? target.closest("[data-flow-dispatch]") : null;
      const id = item?.getAttribute("data-flow-dispatch") ?? null;
      if (id !== null && state.focusedId !== id) {
        state.focusedId = id;
        drawOnceRef.current?.();
      }
    };
    const onFocusOut = (event: FocusEvent) => {
      const next = event.relatedTarget;
      const stillInside =
        isElementOfAnyWindow(next) && nodesLayer.contains(next)
          ? (next.closest("[data-flow-dispatch]")?.getAttribute("data-flow-dispatch") ?? null)
          : null;
      if (state.focusedId !== stillInside) {
        state.focusedId = stillInside;
        drawOnceRef.current?.();
      }
    };

    const ResizeObserverCtor = (
      ownerWindow as Window & { readonly ResizeObserver?: typeof ResizeObserver }
    ).ResizeObserver;
    const resizeObserver =
      typeof ResizeObserverCtor === "function"
        ? new ResizeObserverCtor((entries) => {
            const width = entries[0]?.contentRect.width;
            if (typeof width !== "number" || width <= 0) return;
            const roundedWidth = Math.round(width);
            if (roundedWidth === state.lastObservedWidth) return;
            state.lastObservedWidth = roundedWidth;
            state.stageWidth = width;
            drawOnceRef.current?.();
          })
        : null;
    resizeObserver?.observe(stage);

    ownerDoc.addEventListener("visibilitychange", onVisibilityChange);
    mq?.addEventListener("change", onReducedMotionChange);
    stage.addEventListener("pointerenter", onPointerEnter);
    nodesLayer.addEventListener("mouseover", onMouseOver);
    stage.addEventListener("mouseleave", onMouseLeave);
    nodesLayer.addEventListener("focusin", onFocusIn);
    nodesLayer.addEventListener("focusout", onFocusOut);

    syncMotion();

    return () => {
      stopLoop();
      resizeObserver?.disconnect();
      ownerDoc.removeEventListener("visibilitychange", onVisibilityChange);
      mq?.removeEventListener("change", onReducedMotionChange);
      stage.removeEventListener("pointerenter", onPointerEnter);
      nodesLayer.removeEventListener("mouseover", onMouseOver);
      stage.removeEventListener("mouseleave", onMouseLeave);
      nodesLayer.removeEventListener("focusin", onFocusIn);
      nodesLayer.removeEventListener("focusout", onFocusOut);
      drawOnceRef.current = null;
      engineRef.current = null;
    };
  }, [ownerWindow, uid]);

  return (
    <div ref={stageRef} className="relative w-full overflow-hidden select-none">
      <svg
        ref={svgRef}
        data-slot="subagents-flow-graph"
        role="group"
        aria-label={gt`Agent collaboration timeline`}
        className="pointer-events-none block w-full overflow-visible"
      />
      <div ref={nodesLayerRef} className="pointer-events-none absolute inset-0">
        {props.dispatches.map((dispatch, index) => (
          <FlowDispatchItem
            key={dispatch.id}
            dispatch={dispatch}
            palette={
              props.workerPalettes.get(dispatch.workerKey) ?? {
                kind: "solid",
                color: "#6C7A89",
                presetId: null,
                tier: "fallback",
              }
            }
            branchStatus={props.branchStatuses[index]!}
            threadRef={props.threadRef}
            providers={props.providers}
            providersByEnvironment={props.providersByEnvironment}
            remoteTitlesByKey={props.remoteTitlesByKey}
            openSurfaceIds={props.openSurfaceIds}
            onOpenSideThread={props.onOpenSideThread}
          />
        ))}
      </div>
    </div>
  );
}

export function SubagentsFlowTab(props: {
  readonly flow: CollaborationFlow;
  readonly threadRef: ScopedThreadRef;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly providersByEnvironment?:
    | ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>
    | undefined;
  readonly remoteTitlesByKey: ReadonlyMap<string, string>;
  readonly openSurfaceIds: ReadonlySet<string>;
  readonly onOpenSideThread: (threadId: ThreadId, intent: SideThreadOpenIntent) => void;
}) {
  const gt = useGT();
  const dispatches = resolveFlowTimelineDispatches(props.flow);
  const { coordinator } = props.flow.timeline;
  const coordinatorProvider =
    coordinator.identity.providerInstanceId !== null
      ? props.providers?.find(
          (entry) => entry.instanceId === coordinator.identity.providerInstanceId,
        )
      : undefined;
  const coordinatorPalette = resolveFlowPaletteForIdentity(
    coordinator.identity,
    coordinatorProvider,
    "coordinator",
  );
  const { modelLabel: coordinatorModel } = resolveCollaboratorModelDisplay(
    coordinator.identity,
    props.providers,
  );
  const coordinatorIsBot =
    coordinator.identity.isBot || hasCollaboratorBotIdentity(coordinator.identity);
  const coordinatorLabel = coordinatorIsBot ? coordinator.identity.label : gt`Coordinator`;

  const attentionWorkerKeys = new Set(
    props.flow.nodes.filter((node) => node.needsAttention).map((node) => node.id),
  );

  const workerListForPalettes: Array<{
    readonly workerKey: string;
    readonly identity: CollaborationFlowDispatch["identity"];
    readonly provider: ServerProvider | undefined;
  }> = [];
  const seenWorkerKeys = new Set<string>();
  for (const dispatch of dispatches) {
    if (seenWorkerKeys.has(dispatch.workerKey)) continue;
    seenWorkerKeys.add(dispatch.workerKey);
    const remoteChild = dispatch.childThreadId === null ? dispatch.remote : null;
    const effectiveProviders =
      remoteChild !== null
        ? props.providersByEnvironment?.get(remoteChild.environmentId)
        : props.providers;
    const provider =
      dispatch.identity.providerInstanceId !== null
        ? effectiveProviders?.find(
            (entry) => entry.instanceId === dispatch.identity.providerInstanceId,
          )
        : undefined;
    workerListForPalettes.push({
      workerKey: dispatch.workerKey,
      identity: dispatch.identity,
      provider,
    });
  }
  const workerPalettes = resolveWorkerFlowPalettes(workerListForPalettes);

  const branchStatuses = dispatches.map((dispatch) => {
    const isLatestForWorker = dispatch.turnIndex === dispatch.totalWorkerTurns;
    return resolveFlowBranchStatus(
      dispatch.status,
      isLatestForWorker && attentionWorkerKeys.has(dispatch.workerKey),
    );
  });

  const snapshotDispatches = dispatches.map((dispatch, index) => ({
    id: dispatch.id,
    workerKey: dispatch.workerKey,
    status: branchStatuses[index]!,
    isRemote: dispatch.isRemote,
  }));
  const keySignature = snapshotDispatches
    .map(
      (item) =>
        `${item.id}:${item.workerKey}:${item.status}:${item.isRemote ? "r" : "l"}:${workerPalettes.get(item.workerKey)?.color ?? ""}:${workerPalettes.get(item.workerKey)?.kind ?? ""}`,
    )
    .join("|");

  const snapshot: BraidSnapshot = {
    dispatches: snapshotDispatches,
    palettes: workerPalettes,
    keySignature,
  };

  const orbStyle: CSSProperties =
    coordinatorPalette.kind === "prism"
      ? { background: GEMINI_PRISM_CSS }
      : coordinatorPalette.kind === "mono"
        ? { background: "var(--card)", border: "2px solid var(--foreground)" }
        : { background: coordinatorPalette.color };

  if (dispatches.length === 0) {
    return (
      <div
        data-slot="subagents-braided-flow"
        data-testid="subagents-flow-tab"
        className="m-2 flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border/60 px-4 py-10 text-center"
      >
        <p className="text-xs text-muted-foreground">
          <T>No dispatches recorded yet</T>
        </p>
      </div>
    );
  }

  return (
    <div
      data-slot="subagents-braided-flow"
      data-testid="subagents-flow-tab"
      className="flex min-w-0 flex-col"
    >
      <div
        data-flow-coordinator="true"
        className="flex items-center justify-between gap-2 pt-3 pr-3.5 pb-1"
      >
        <div className="flex min-w-0 items-center gap-2 pl-9.5">
          <span
            aria-hidden="true"
            className="ml-0.5 size-3 shrink-0 rounded-full ring-4 ring-foreground/8"
            style={orbStyle}
          />
          {coordinatorIsBot ? (
            <FlowBotAvatar
              environmentId={props.threadRef.environmentId}
              identity={coordinator.identity}
              provider={coordinatorProvider}
              palette={coordinatorPalette}
              status={resolveFlowBranchStatus(coordinator.status, false)}
              sizeClassName="size-4.5"
            />
          ) : null}
          <span className="truncate text-xs font-semibold tracking-tight text-foreground">
            {coordinatorLabel}
          </span>
          {coordinatorModel !== null ? (
            <span className="truncate text-2xs text-muted-foreground">{coordinatorModel}</span>
          ) : null}
        </div>
        <span className="shrink-0 font-mono text-2xs tabular-nums text-muted-foreground">
          {gt`${plural(
            { count: dispatches.length },
            {
              one: part`${{ count: dispatches.length }} dispatch`,
              other: part`${{ count: dispatches.length }} dispatches`,
            },
          )}`}
        </span>
      </div>

      <BraidedFlowStage
        dispatches={dispatches}
        branchStatuses={branchStatuses}
        workerPalettes={workerPalettes}
        snapshot={snapshot}
        threadRef={props.threadRef}
        providers={props.providers}
        providersByEnvironment={props.providersByEnvironment}
        remoteTitlesByKey={props.remoteTitlesByKey}
        openSurfaceIds={props.openSurfaceIds}
        onOpenSideThread={props.onOpenSideThread}
      />

      <div className="flex items-center gap-2.5 border-t border-border/60 bg-muted/15 px-3 py-1.5 text-2xs text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <svg width="16" height="12" viewBox="0 0 16 12" aria-hidden="true">
            <path
              d="M3 1 C11 1, 11 11, 3 11"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              opacity="0.65"
            />
          </svg>
          <T context="flow legend, completed branch returned to spine">Merged</T>
        </span>
        <span className="inline-flex items-center gap-1">
          <svg width="16" height="12" viewBox="0 0 16 12" aria-hidden="true">
            <path
              d="M3 1 C9 1, 11 5, 12 9"
              fill="none"
              stroke="var(--info)"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
            <circle cx="12" cy="9" r="2.2" fill="var(--info)" />
          </svg>
          <T>Working</T>
        </span>
      </div>
    </div>
  );
}
