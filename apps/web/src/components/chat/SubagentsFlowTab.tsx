import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  sideThreadOpenIntentOf,
  type SideThreadOpenIntent,
} from "@t3tools/client-runtime/side-thread";
import {
  hasCollaboratorBotIdentity,
  type CollaborationFlow,
  type CollaborationFlowDispatch as Dispatch,
} from "@t3tools/client-runtime/state/subagent-collaboration-view";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ServerProvider } from "@t3tools/contracts/server";
import { msg, part, plural, T, useGT, useMessages } from "gt-react";
import { ChevronLeftIcon, ChevronRightIcon, HistoryIcon, PauseIcon, PlayIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, useLayoutEffect, type CSSProperties } from "react";

import { useSideThreadTrigger } from "~/hooks/useSideThreadTrigger";
import type { MessageResolver } from "~/i18n/messages";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { cn, isMacPlatform } from "~/lib/utils";
import { observeVisibleAnimation } from "~/lib/visibleAnimation";
import { linkedThreadSurface } from "~/linkedThreadSurface";
import { useQuietThreadShell } from "~/state/entities";
import { useLinkedThreadOpener } from "~/state/linkedThreadView";

import { BotAvatar } from "../BotAvatar";
import { botAvatarProviderFromServerProvider } from "../botDisplay";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { AgentElapsed } from "./AgentElapsed";
import { resolveCollaboratorModelDisplay } from "./threadSubagentsPanel.logic";
import {
  flowLayout,
  resolveFlowTimelineDispatches,
  flowColor,
  railGeometry,
  type Layout,
  type Status,
} from "./subagentsFlowLayout";

type Props = {
  readonly flow: CollaborationFlow;
  readonly threadRef: ScopedThreadRef;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly providersByEnvironment?:
    | ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>
    | undefined;
  readonly remoteTitlesByKey: ReadonlyMap<string, string>;
  readonly openSurfaceIds: ReadonlySet<string>;
  readonly onOpenSideThread: (threadId: ThreadId, intent: SideThreadOpenIntent) => void;
};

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

function identityInfo(props: Props, identity: Dispatch["identity"], remote?: Dispatch["remote"]) {
  const providers = remote
    ? props.providersByEnvironment?.get(remote.environmentId)
    : props.providers;
  const provider = providers?.find((p) => p.instanceId === identity.providerInstanceId);
  const bot = identity.isBot || hasCollaboratorBotIdentity(identity);
  const { modelLabel, effort } = resolveCollaboratorModelDisplay(identity, providers);
  const color = flowColor(identity, provider);
  const avatar = bot ? (
    <span data-flow-bot-avatar="true" className="inline-flex">
      <BotAvatar
        environmentId={remote?.environmentId ?? props.threadRef.environmentId}
        presetId={identity.avatarPresetId}
        customAvatarUrl={identity.avatarUrl}
        badgeText={identity.badgeText}
        accentColor={identity.accentColor}
        model={identity.model}
        driverKind={identity.driverKind}
        provider={
          provider
            ? botAvatarProviderFromServerProvider(provider)
            : identity.driverKind
              ? { driverKind: identity.driverKind, displayName: identity.label }
              : null
        }
        size="sm"
      />
    </span>
  ) : (
    <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
  );
  return {
    bot,
    avatar,
    color,
    modelLabel,
    effort,
    label: identity.label,
  };
}

function FlowRow({
  context,
  dispatch,
  state,
  offset,
  expanded,
  dimmed,
  replaying,
  highlight,
}: {
  context: Props;
  dispatch: Dispatch;
  state: Status;
  offset: number;
  expanded: boolean;
  dimmed: boolean;
  replaying: boolean;
  highlight: (id: string | null) => void;
}) {
  const gt = useGT(),
    m = useMessages(),
    trigger = useSideThreadTrigger();
  const remote = dispatch.childThreadId === null ? dispatch.remote : null;
  const ref = remote ? scopeThreadRef(remote.environmentId, remote.threadId) : null;
  const shell = useQuietThreadShell(ref);
  const title =
    (ref &&
      (shell?.title?.trim() || context.remoteTitlesByKey.get(scopedThreadKey(ref))?.trim())) ||
    dispatch.title ||
    dispatch.identity.label;
  const linked = useLinkedThreadOpener(context.threadRef, remote ?? undefined, title);
  const { avatar, bot, label, modelLabel, effort, color } = identityInfo(
    context,
    dispatch.identity,
    remote,
  );
  const surfaceId =
    dispatch.childThreadId !== null
      ? `thread:${dispatch.childThreadId}`
      : remote !== null
        ? linkedThreadSurface({
            viaEnvironmentId: context.threadRef.environmentId,
            environmentId: remote.environmentId,
            threadId: remote.threadId,
            label: remote.label,
            title,
          }).id
        : null;
  const selected = surfaceId !== null && context.openSurfaceIds.has(surfaceId);
  function open(intent: SideThreadOpenIntent) {
    if (dispatch.childThreadId !== null) context.onOpenSideThread(dispatch.childThreadId, intent);
    else linked?.open(intent);
  }
  const handlers =
    dispatch.childThreadId !== null || linked
      ? trigger(open, linked ? { panel: linked.mode === "linked" } : undefined)
      : null;
  const interactive = !!handlers?.onClick;
  const live = state === "working" || state === "attention";
  const elapsed = live && replaying ? null : formatFlowElapsedMs(dispatch.elapsedMs, m);
  return (
    <div
      data-flow-dispatch={dispatch.id}
      data-flow-worker={dispatch.workerKey}
      data-flow-status={state}
      data-flow-bot={bot}
      data-flow-remote={dispatch.isRemote || undefined}
      data-selected={selected}
      data-expanded={expanded}
      role={interactive ? "button" : undefined}
      tabIndex={0}
      aria-label={interactive ? gt`Open ${{ label: title }}` : undefined}
      {...handlers}
      onKeyDown={(event) => {
        handlers?.onKeyDown?.(event);
        if (
          !event.defaultPrevented &&
          interactive &&
          (event.key === "Enter" || event.key === " ")
        ) {
          event.preventDefault();
          open(sideThreadOpenIntentOf(event, isMacPlatform(navigator.platform)));
        }
      }}
      onMouseEnter={() => highlight(dispatch.id)}
      onMouseLeave={() => highlight(null)}
      onFocus={() => highlight(dispatch.id)}
      onBlur={() => highlight(null)}
      style={{ paddingLeft: offset }}
      className={cn(
        "metro-row group min-h-[56px] pb-1 outline-none transition-opacity motion-reduce:transition-none",
        interactive && "cursor-pointer",
        dimmed && "opacity-28",
      )}
    >
      <div className="metro-card rounded-lg px-2 pt-1.25 pb-1.5 group-focus-visible:outline-2 group-focus-visible:-outline-offset-2 group-focus-visible:outline-ring">
        <div
          className={cn(
            "text-xs leading-5 wrap-anywhere",
            state === "done" ? "text-foreground/80" : "font-medium",
            expanded && "font-semibold text-foreground",
          )}
        >
          {title}
        </div>
        <div className="mt-[3px] flex min-h-[18px] items-center gap-1 text-2xs text-muted-foreground">
          {(bot || state !== "working") && avatar}
          {state === "working" && (
            <span
              className="metro-pulse size-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: color }}
            />
          )}
          <span className="truncate">{bot ? label : (modelLabel ?? label)}</span>
          {dispatch.totalWorkerTurns > 1 && (
            <span className="shrink-0 font-mono text-3xs">
              #{dispatch.turnIndex}/{dispatch.totalWorkerTurns}
            </span>
          )}
          {remote && <span className="truncate"> · {gt`on ${{ label: remote.label }}`}</span>}
          {(state !== "done" || elapsed) && <span aria-hidden>·</span>}
          {state === "working" ? (
            <span className="text-info">
              <T>Working</T>
            </span>
          ) : state === "attention" ? (
            <span className="text-warning">
              <T>Needs attention</T>
            </span>
          ) : state === "failed" ? (
            <span className="text-destructive">
              <T>Failed</T>
            </span>
          ) : (
            elapsed
          )}
        </div>
        <div className="metro-details">
          <div className="min-h-0 overflow-hidden">
            {dispatch.summary && !(replaying && state === "working") && (
              <p className="mt-1.5 line-clamp-3 text-2xs text-foreground/75">{dispatch.summary}</p>
            )}
            <div className="mt-1 flex justify-between gap-2 text-3xs text-muted-foreground">
              <span className="truncate">
                {[modelLabel ?? dispatch.identity.label, effort].filter(Boolean).join(" · ")}
                {live && !replaying && dispatch.startedAt ? (
                  <>
                    {" "}
                    · <AgentElapsed agent={dispatch} />
                  </>
                ) : (
                  elapsed && ` · ${elapsed}`
                )}
              </span>
              {interactive && (
                <span className="shrink-0 text-primary">{gt({
                  context: "link cue to open a worker thread",
                })`Open thread ↗`}</span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

const vertical = { gradientUnits: "userSpaceOnUse", x1: 0, x2: 0 } as const;
const white = "var(--color-white, white)";

function Beam({
  id,
  x,
  multi,
  index = 0,
}: {
  id: string;
  x: number;
  multi?: boolean;
  index?: number;
}) {
  const main = multi === undefined,
    width = main ? 3 : 1.75,
    height = main ? 125 : multi ? 52 : 6,
    durationSec = main ? 4.4 : multi ? 2.3 : 1.6;
  const left = x - width / 2;
  const start = main ? "var(--coord) 65%" : "var(--coord) 68%";
  const end = main ? "var(--info) 90%" : "currentColor 42%";
  return (
    <>
      <defs>
        <linearGradient id={id} {...vertical} y1="0" y2={height}>
          <stop stopColor={white} stopOpacity="0" />
          <stop offset={main ? 0.45 : 0.36} stopColor={`color-mix(in srgb,${start},white)`} />
          <stop offset={main ? 0.75 : 0.74} stopColor={`color-mix(in srgb,${end},white)`} />
          <stop offset="1" stopColor={white} stopOpacity="0" />
        </linearGradient>
        {main ? (
          <>
            <linearGradient data-fade="" id={id + "-fade"} {...vertical} y1="18">
              <stop stopColor={white} />
              <stop stopColor={white} />
              <stop offset="1" stopColor="var(--color-black, black)" />
            </linearGradient>
            <mask
              id={id + "-mask"}
              maskUnits="userSpaceOnUse"
              x="15"
              y="18"
              width="6"
              height="100%"
            >
              <rect x="15" y="18" width="6" height="100%" fill={`url(#${id}-fade)`} />
            </mask>
          </>
        ) : (
          <clipPath id={id + "-clip"}>
            <rect x={left} width={width} />
          </clipPath>
        )}
      </defs>
      <g
        mask={main ? `url(#${id}-mask)` : undefined}
        clipPath={main ? undefined : `url(#${id}-clip)`}
      >
        <rect
          className="metro-beam"
          x={left}
          width={width}
          height={height}
          fill={`url(#${id})`}
          style={{
            animationDuration: `${durationSec}s`,
            animationTimingFunction: `steps(${Math.round(durationSec * 60)}, end)`,
            animationDelay: `-${main ? 1.3 : (index + 1) * 0.31}s`,
          }}
        />
      </g>
    </>
  );
}

function syncDiagram(svg: SVGSVGElement, layout: Layout, traced: string | null, animate: boolean) {
  const metro = svg.parentElement!;
  const cards = [...metro.querySelectorAll<HTMLElement>("[data-flow-dispatch]")];
  const stations = svg.querySelectorAll<SVGGElement>("[data-station]");
  const spine = svg.querySelector("[data-spine-gradient]")!,
    lines = svg.querySelectorAll("line");
  const fade = animate ? svg.querySelector("[data-fade]") : null;
  const main = animate ? svg.querySelector<SVGRectElement>(".layer-spine .metro-beam") : null;
  const ys: number[] = [];
  let prevHeight = 0;
  const rails = Array.from(svg.querySelectorAll<SVGGElement>("[data-track]"), (node) => {
    const { first, last, lane, status } = layout.tracks[Number(node.dataset.track)]!;
    const merged = status === "done";
    const lead = traced ? node.dataset.flowStrand === traced : !merged;
    const x = layout.laneX(lane);
    const path = node.querySelector("[data-rail]")!,
      casing = node.querySelector("[data-casing]"),
      gradient = node.querySelector("[data-rail-gradient]")!;
    const clip = animate ? node.querySelector("clipPath rect") : null,
      beam = animate ? node.querySelector<SVGRectElement>(".metro-beam") : null;
    let from = -1,
      to = -1;
    return (bottom: number, heightChanged: boolean) => {
      if (from === ys[first] && to === ys[last] && !(heightChanged && merged && lead)) return;
      from = ys[first]!;
      to = ys[last]!;
      const g = railGeometry(x, from, to, bottom, merged, lead);
      path.setAttribute("d", g.d);
      casing?.setAttribute("d", g.casing);
      if (lead) setGradient(gradient, g.start, g.end, g.enter.start, g.exit?.end);
      if (beam && clip) {
        clip.setAttribute("y", String(g.enter.end));
        clip.setAttribute("height", String(Math.max(0, to - g.enter.end)));
        beam.style.setProperty("--from", `${g.enter.end - Number(beam.getAttribute("height"))}px`);
        beam.style.setProperty("--to", `${to}px`);
      }
    };
  });
  function draw() {
    const height = metro.offsetHeight,
      bottom = height - 10;
    if (height < 90) return;
    let changed = cards.length;
    for (let i = 0; i < cards.length; i++) {
      const y = cards[i]!.offsetTop + 26;
      if (ys[i] !== y) {
        ys[i] = y;
        changed = Math.min(changed, i);
      }
    }
    const resized = height !== prevHeight;
    if (!resized && changed === cards.length) return;
    if (resized) {
      prevHeight = height;
      svg.setAttribute("height", String(height));
      for (const line of lines) line.setAttribute("y2", String(bottom));
      setGradient(spine, 18, bottom, 50, bottom - 28);
      if (fade) setGradient(fade, 18, bottom, bottom - 34);
      main?.style.setProperty("--from", "-107px");
      main?.style.setProperty("--to", `${bottom}px`);
    }
    for (const update of rails) update(bottom, resized);
    for (let i = changed; i < stations.length; i++)
      stations[i]!.setAttribute(
        "transform",
        `translate(${layout.laneX(layout.rows[i]!.track.lane)} ${ys[i]})`,
      );
  }
  const ownerWindow = metro.ownerDocument.defaultView!;
  const observer = new ownerWindow.ResizeObserver(draw);
  observer.observe(metro);
  for (const card of cards) observer.observe(card);
  draw();
  return () => observer.disconnect();
}

function setGradient(el: Element, start: number, end: number, a: number, b?: number) {
  const span = end - start;
  if (!Number.isFinite(span) || span <= 0) return;
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  el.setAttribute("y1", String(start));
  el.setAttribute("y2", String(end));
  el.children[1]!.setAttribute("offset", String(clamp((a - start) / span)));
  if (b !== undefined) el.children[2]!.setAttribute("offset", String(clamp((b - start) / span)));
}

function Diagram({
  layout,
  traced,
  colors,
  animate,
}: {
  layout: Layout;
  traced: string | null;
  colors: ReadonlyMap<string, string>;
  animate: boolean;
}) {
  const gt = useGT(),
    uid = useId().replaceAll(":", "");
  const ref = useRef<SVGSVGElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Align SVG switches and live beams to normal-flow cards before paint, including during drawer transitions.
  useLayoutEffect(
    () => syncDiagram(ref.current!, layout, traced, animate),
    [layout, traced, animate],
  );
  const { rows, tracks, laneX } = layout;
  function ink(status: Status, key: string) {
    return status === "attention"
      ? "var(--warning)"
      : status === "failed"
        ? "var(--destructive)"
        : colors.get(key)!;
  }
  function layer(active: boolean) {
    return tracks.map(({ lane, first, last, status }, index) => {
      const { workerKey, isRemote } = rows[first]!.dispatch;
      if ((traced === workerKey) !== active) return null;
      const id = `${uid}-${index}`,
        x = laneX(lane);
      const color = ink(status, workerKey);
      const stroke =
        active || (!traced && status !== "done")
          ? `url(#${id})`
          : traced
            ? "var(--dim-rail)"
            : "color-mix(in oklch,currentColor 18%,var(--rail))";
      return (
        <g key={workerKey} data-track={index} data-flow-strand={workerKey} color={color}>
          <defs>
            <linearGradient data-rail-gradient="" id={id} {...vertical}>
              <stop stopColor="currentColor" stopOpacity="0" />
              <stop stopColor="currentColor" />
              {status === "done" && <stop stopColor="currentColor" />}
              <stop offset="1" stopColor="currentColor" stopOpacity={status === "done" ? 0 : 1} />
            </linearGradient>
          </defs>
          {lane >= 2 && (
            <path
              data-casing=""
              stroke="var(--card)"
              strokeWidth="5.5"
              opacity={traced && !active ? 0 : 1}
            />
          )}
          <path
            data-rail=""
            stroke={stroke}
            strokeWidth={active ? 2.25 : 1.75}
            strokeDasharray={isRemote ? "4 3" : undefined}
          />
          {animate && status === "working" && (!traced || active) && (
            <Beam id={id + "-beam"} x={x} index={first} multi={first !== last} />
          )}
        </g>
      );
    });
  }
  return (
    <svg
      ref={ref}
      data-slot="subagents-flow-graph"
      role="group"
      aria-label={gt`Agent collaboration timeline`}
      className="pointer-events-none absolute inset-0 w-full"
    >
      <g className="layer-spine" opacity={traced ? 0.48 : 1}>
        <defs>
          <linearGradient id={uid} data-spine-gradient="" {...vertical}>
            <stop stopColor="var(--coord)" />
            <stop stopColor="var(--spine)" />
            <stop stopColor="var(--spine)" />
            <stop offset="1" stopColor="var(--spine)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <line stroke={`url(#${uid})`} x1="18" x2="18" y1="18" strokeWidth="6.5" opacity=".19" />
        <line stroke={`url(#${uid})`} x1="18" x2="18" y1="18" strokeWidth="3" />
        {animate && <Beam id={uid + "-main"} x={18} />}
      </g>
      <g className="layer-muted">{layer(false)}</g>
      <g className="layer-traced">{layer(true)}</g>
      <g className="layer-stations">
        <g transform="translate(18 18)" fill="var(--coord)">
          <circle r="9" fill="var(--card)" />
          <circle r="9" className="metro-pulse" fillOpacity=".22" />
          <circle r="5.7" stroke="var(--card)" strokeWidth="1.6" />
        </g>
        {rows.map(({ dispatch, track, state }, i) => {
          const color =
            traced && traced !== dispatch.workerKey
              ? "var(--dim-rail)"
              : !traced && track.status === "done"
                ? "color-mix(in oklch," + colors.get(dispatch.workerKey) + " 34%,var(--rail))"
                : ink(track.status, dispatch.workerKey);
          return (
            <g data-station="" key={dispatch.id} fill={color}>
              <circle r={state === "working" ? 6.5 : 5.1} fill="var(--card)" />
              {i !== track.last ? (
                <circle r="3.1" stroke={color} fill="var(--card)" strokeWidth="1.75" />
              ) : state === "attention" ? (
                <polygon
                  points="0,-4.4 4.4,0 0,4.4 -4.4,0"
                  stroke={color}
                  fill="var(--card)"
                  strokeWidth="1.8"
                />
              ) : state === "working" ? (
                <>
                  <circle className="metro-pulse" r="6" fillOpacity=".26" />
                  <circle r="3.35" />
                </>
              ) : (
                <circle r={state === "failed" ? 3.4 : 2.6} />
              )}
            </g>
          );
        })}
      </g>
    </svg>
  );
}

export function SubagentsFlowTab(props: Props) {
  const gt = useGT(),
    owner = useOwnerWindow();
  const dispatches = resolveFlowTimelineDispatches(props.flow);
  const n = dispatches.length;
  const [open, setOpen] = useState(false),
    [playing, setPlaying] = useState(false);
  const [cursor, setCursor] = useState<number | null>(null);
  const step = cursor === null ? null : Math.min(cursor, n);
  const [pin, setPin] = useState<string | null>(null),
    [hover, setHover] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const layout = flowLayout(props.flow, dispatches, step);
  const { rows, tracks, laneX, peak } = layout;
  const active = new Set(rows.map((r) => r.dispatch.workerKey));
  const pinned = pin && active.has(pin) ? pin : null;
  const traced = rows.find((r) => r.dispatch.id === hover)?.dispatch.workerKey ?? pinned;
  const animate = step === null && tracks.some((t) => t.status === "working");
  const workers = new Map<string, ReturnType<typeof identityInfo>>();
  for (const d of dispatches)
    if (!workers.has(d.workerKey))
      workers.set(
        d.workerKey,
        identityInfo(props, d.identity, d.childThreadId === null ? d.remote : null),
      );
  const colors = new Map([...workers].map(([key, w]) => [key, w.color]));
  const coordinator = identityInfo(props, props.flow.timeline.coordinator.identity);
  function highlight(id: string | null) {
    owner.clearTimeout(timer.current);
    timer.current = owner.setTimeout(() => setHover(id), 35);
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cancel pending pointer work when its window or panel closes.
  useEffect(() => () => owner.clearTimeout(timer.current), [owner]);
  function seek(next: number | null) {
    setPlaying(false);
    setCursor(next);
    setHover(null);
    owner.clearTimeout(timer.current);
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Playback owns one timer until paused, closed, or caught up.
  useEffect(() => {
    if (!playing || step === null) return;
    const id = owner.setTimeout(() => {
      if (step >= n) setPlaying(false);
      setCursor(step >= n ? null : step + 1);
    }, 950);
    return () => owner.clearTimeout(id);
  }, [owner, playing, step, n]);
  if (!n)
    return (
      <div
        data-testid="subagents-flow-tab"
        className="m-2 rounded-lg border border-dashed px-4 py-10 text-center text-xs text-muted-foreground"
      >
        <T>No dispatches recorded yet</T>
      </div>
    );
  const current = step ?? n;
  const replayLabel = <T context="replay dispatch timeline">Replay</T>;
  return (
    <div
      data-testid="subagents-flow-tab"
      className="min-w-0"
      onKeyDown={(e) => {
        if (e.key === "Escape" && (pin || hover)) {
          e.stopPropagation();
          setPin(null);
          owner.clearTimeout(timer.current);
          setHover(null);
        }
      }}
    >
      <div className="flex flex-wrap items-center gap-x-1 gap-y-1 border-b border-border/60 px-2 py-2">
        <Button
          size="xs-pill"
          variant={pinned ? "outline" : "secondary"}
          aria-pressed={!pinned}
          onClick={() => setPin(null)}
        >
          <T>All</T>
        </Button>
        {[...workers].map(([key, w]) => (
          <SharedTooltipTrigger
            key={key}
            label={w.label}
            render={
              <Button
                data-flow-chip={key}
                disabled={!active.has(key)}
                aria-pressed={pinned === key}
                variant={pinned === key ? "secondary" : "outline"}
                size="xs-pill"
                onClick={() => setPin(pinned === key ? null : key)}
              />
            }
          >
            {w.avatar}
            <span className="max-w-24 truncate text-2xs">{w.label}</span>
          </SharedTooltipTrigger>
        ))}
        <SharedTooltipTrigger
          label={replayLabel}
          render={
            <Button
              variant="ghost-muted"
              size="icon-micro"
              className="ml-auto"
              aria-expanded={open}
              onClick={() => {
                if (open) seek(null);
                setOpen(!open);
              }}
            />
          }
        >
          <HistoryIcon />
          <span className="sr-only">{replayLabel}</span>
        </SharedTooltipTrigger>
      </div>
      {open && (
        <div className="flex items-center gap-1 border-b bg-muted/50 p-2 text-2xs">
          <Button
            variant="ghost-muted"
            size="icon-micro"
            aria-label={gt`Previous step`}
            disabled={current <= 1}
            onClick={() => seek(current - 1)}
          >
            <ChevronLeftIcon />
          </Button>
          <Button
            variant="ghost-muted"
            size="icon-micro"
            aria-label={playing ? gt`Pause replay` : gt`Play replay`}
            onClick={() => {
              if (!playing && current === n) seek(1);
              setPlaying(!playing);
            }}
          >
            {playing ? <PauseIcon /> : <PlayIcon />}
          </Button>
          <Button
            variant="ghost-muted"
            size="icon-micro"
            aria-label={gt`Next step`}
            disabled={step === null}
            onClick={() => seek(current >= n ? null : current + 1)}
          >
            <ChevronRightIcon />
          </Button>
          <input
            type="range"
            aria-label={gt`Dispatch step`}
            min={1}
            max={n}
            value={current}
            onChange={(e) => {
              const next = e.currentTarget.valueAsNumber;
              seek(next >= n ? null : next);
            }}
            className="min-w-0 flex-1 accent-primary"
          />
          <output>
            {current}/{n}
          </output>
          <Button
            size="micro"
            variant={step === null ? "secondary" : "ghost-muted"}
            aria-pressed={step === null}
            onClick={() => seek(null)}
          >
            <span className="size-1.5 rounded-full bg-info" />
            <T context="return to live dispatches">Live</T>
          </Button>
        </div>
      )}
      <div className="pr-2 pl-1">
        <div
          ref={animate ? observeVisibleAnimation : undefined}
          className="metro-flow relative mx-auto mt-2 max-w-lg pb-8.5"
          data-live={animate}
          style={{ "--coord": coordinator.color } as CSSProperties}
        >
          <Diagram layout={layout} traced={traced} colors={colors} animate={animate} />
          <div
            data-flow-coordinator="true"
            className="flex h-[38px] items-center gap-2 pr-2 pb-0.5 pl-8.5 text-2xs text-muted-foreground"
          >
            {coordinator.bot && coordinator.avatar}
            <span className="truncate text-xs font-semibold text-foreground">
              {coordinator.bot ? coordinator.label : gt`Coordinator`}
            </span>
            <span className="truncate">{coordinator.modelLabel}</span>
            <span className="ml-auto shrink-0">{gt`${plural({ count: rows.length }, { one: part`${{ count: rows.length }} dispatch`, other: part`${{ count: rows.length }} dispatches` })}`}</span>
          </div>
          {rows.map(({ dispatch, state, max }) => (
            <FlowRow
              key={dispatch.id}
              context={props}
              dispatch={dispatch}
              state={state}
              offset={laneX(peak <= 4 ? peak : Math.max(max, 4)) + 12}
              expanded={hover === dispatch.id}
              dimmed={!!traced && traced !== dispatch.workerKey}
              replaying={step !== null}
              highlight={highlight}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
