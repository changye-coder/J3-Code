import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, MessageSquareIcon, Minimize2Icon } from "lucide-react";
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";

import { useComposerDraftStore } from "~/composerDraftStore";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { subscribeFloatingComposerReveal } from "./floatingComposerStore";
import { threadContextDropTargetProps, useThreadContextDrop } from "./threadContextDrag";
import type { ThreadContextDropRef } from "./threadContextDrop.logic";

interface FloatingMaximizedComposerProps {
  readonly environmentId: EnvironmentId;
  readonly threadKey: string;
  readonly draftTargetKey: string;
  readonly threadTitle: string;
  readonly isWorking: boolean;
  readonly onExitMaximize: () => void;
  readonly onFocusComposer: () => void;
  readonly onDropThreadContexts: (refs: ReadonlyArray<ThreadContextDropRef>) => void;
  readonly children: ReactNode;
}

export function FloatingMaximizedComposer(props: FloatingMaximizedComposerProps) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const expandedRef = useRef(expanded);
  const pillRef = useRef<HTMLButtonElement | null>(null);
  const draft = useComposerDraftStore(
    (state) => state.draftsByThreadKey[props.draftTargetKey] ?? null,
  );
  const promptPreview = draft?.prompt.trim() ?? "";
  const contextCount =
    (draft?.images.length ?? 0) +
    (draft?.files.length ?? 0) +
    (draft?.previewAnnotations.length ?? 0) +
    (draft?.threadContexts.length ?? 0) +
    (draft?.terminalContexts.length ?? 0) +
    (draft?.reviewComments.length ?? 0) +
    (draft?.environmentContexts.length ?? 0);

  const setExpandedState = (next: boolean) => {
    expandedRef.current = next;
    setExpanded(next);
  };

  const reveal = useEffectEvent((): boolean => {
    const wasCollapsed = !expandedRef.current;
    setExpandedState(true);
    requestAnimationFrame(() => props.onFocusComposer());
    return wasCollapsed;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to external Add-to-Chat and focus-composer reveal requests while maximized
  useEffect(
    () =>
      subscribeFloatingComposerReveal(props.threadKey, {
        isCollapsed: () => !expandedRef.current,
        reveal: () => reveal(),
      }),
    [props.threadKey],
  );

  useThreadContextDrop(pillRef, props.environmentId, props.threadKey, (refs) => {
    setExpandedState(true);
    props.onDropThreadContexts(refs);
    requestAnimationFrame(() => props.onFocusComposer());
  });

  return (
    <div
      data-floating-maximized-composer="true"
      onKeyDown={(event) => {
        if (expanded && event.key === "Escape" && !event.defaultPrevented) {
          event.preventDefault();
          event.stopPropagation();
          setExpandedState(false);
        }
      }}
      className="pointer-events-none absolute inset-x-0 bottom-3 z-40 flex flex-col items-center px-3 sm:px-6"
    >
      {/* Keep children and pillRef mounted across expand/collapse so ChatComposer state and drop listeners persist. */}
      <div
        aria-hidden={!expanded || undefined}
        className={cn(
          expanded
            ? "pointer-events-auto flex max-h-[min(70vh,calc(100vh-5rem))] w-full max-w-3xl flex-col rounded-2xl border border-border/80 bg-background/95 shadow-2xl ring-1 ring-black/5 backdrop-blur-md dark:ring-white/10"
            : "hidden",
        )}
      >
        <div className="flex shrink-0 items-center justify-between gap-2 rounded-t-2xl border-b border-border/60 bg-muted/35 px-3 py-1.5">
          <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
            <span
              aria-hidden="true"
              className={cn(
                "size-2 shrink-0 rounded-full",
                props.isWorking ? "bg-primary" : "bg-muted-foreground/40",
              )}
            />
            <span className="truncate font-medium text-foreground">
              {props.threadTitle || gt`Floating composer`}
            </span>
            {contextCount > 0 ? (
              <span className="shrink-0 rounded-full bg-primary/15 px-1.5 py-0.5 text-2xs font-medium text-primary">
                +{contextCount}
              </span>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <SharedTooltipTrigger
              render={
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={props.onExitMaximize}
                  aria-label={gt`Restore split view`}
                />
              }
              label={<T>Restore split view</T>}
            >
              <Minimize2Icon className="size-3.5" />
              <span className="hidden sm:inline">
                <T>Split</T>
              </span>
            </SharedTooltipTrigger>
            <SharedTooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  onClick={() => setExpandedState(false)}
                  aria-label={gt`Collapse floating composer`}
                />
              }
              label={<T>Collapse</T>}
            >
              <ChevronDownIcon className="size-3.5" />
            </SharedTooltipTrigger>
          </div>
        </div>
        <div className="min-h-0 px-2 pb-2 pt-1.5">{props.children}</div>
      </div>
      <button
        ref={pillRef}
        type="button"
        onClick={reveal}
        {...threadContextDropTargetProps()}
        className={cn(
          expanded
            ? "hidden"
            : "pointer-events-auto flex max-w-[min(calc(100vw-2rem),28rem)] cursor-pointer items-center gap-2.5 rounded-full border border-border/80 bg-background/95 px-4 py-2 text-sm text-muted-foreground shadow-xl ring-1 ring-inset ring-black/5 backdrop-blur-md transition-[border-color,background-color,box-shadow,color] hover:border-border hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring dark:ring-white/10",
          "data-[thread-context-over=true]:border-primary data-[thread-context-over=true]:bg-accent/60 data-[thread-context-over=true]:text-foreground data-[thread-context-over=true]:ring-2 data-[thread-context-over=true]:ring-inset data-[thread-context-over=true]:ring-primary/50",
        )}
      >
        <span className="relative flex shrink-0 items-center">
          <MessageSquareIcon
            className={cn("size-4", props.isWorking ? "text-primary" : "text-muted-foreground")}
          />
          {props.isWorking ? (
            <span
              aria-hidden="true"
              className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-primary"
            />
          ) : null}
        </span>
        <span className="min-w-0 truncate">
          {promptPreview.length > 0 ? promptPreview : gt`Ask anything…`}
        </span>
        {contextCount > 0 ? (
          <span className="shrink-0 rounded-full bg-primary/15 px-1.5 py-0.5 text-2xs font-medium text-primary">
            +{contextCount}
          </span>
        ) : null}
      </button>
    </div>
  );
}
