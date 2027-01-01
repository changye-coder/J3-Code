import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, MessageSquareIcon, Minimize2Icon } from "lucide-react";
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";

import { useComposerDraftStore } from "~/composerDraftStore";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR } from "./composerFocusRedirect";
import { subscribeFloatingComposerReveal } from "./floatingComposerStore";
import { threadContextDropTargetProps, useThreadContextDrop } from "./threadContextDrag";
import type { ThreadContextDropRef } from "./threadContextDrop.logic";

const FLOATING_ESCAPE_LAYER = `${TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR}, [data-composer-stash-drawer="true"], [data-mcp-app-fullscreen]`;

function selectDraftContextCount(draftTargetKey: string) {
  return (state: ReturnType<typeof useComposerDraftStore.getState>): number => {
    const draft = state.draftsByThreadKey[draftTargetKey];
    if (!draft) return 0;
    return (
      draft.images.length +
      draft.files.length +
      draft.persistedAttachments.length +
      draft.previewAnnotations.length +
      draft.threadContexts.length +
      draft.terminalContexts.length +
      draft.reviewComments.length +
      draft.environmentContexts.length +
      (draft.replyTo !== null ? 1 : 0)
    );
  };
}

function FloatingComposerContextBadge(props: { readonly draftTargetKey: string }) {
  const contextCount = useComposerDraftStore(selectDraftContextCount(props.draftTargetKey));
  if (contextCount <= 0) return null;
  return (
    <span className="shrink-0 rounded-full bg-primary/15 px-1.5 py-0.5 text-2xs font-medium text-primary">
      +{contextCount}
    </span>
  );
}

function CollapsedComposerPromptPreview(props: { readonly draftTargetKey: string }) {
  const gt = useGT();
  const promptPreview = useComposerDraftStore(
    (state) => state.draftsByThreadKey[props.draftTargetKey]?.prompt.trim() ?? "",
  );
  return (
    <span className="min-w-0 truncate">
      {promptPreview.length > 0 ? promptPreview : gt`Ask anything…`}
    </span>
  );
}

interface FloatingMaximizedComposerProps {
  readonly maximized: boolean;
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
  const [trackedScope, setTrackedScope] = useState(() => ({
    maximized: props.maximized,
    threadKey: props.threadKey,
  }));
  const expandedRef = useRef(false);
  const pillRef = useRef<HTMLButtonElement | null>(null);
  const pendingFocusRafRef = useRef<{ readonly view: Window; readonly id: number } | null>(null);

  if (trackedScope.maximized !== props.maximized || trackedScope.threadKey !== props.threadKey) {
    setTrackedScope({ maximized: props.maximized, threadKey: props.threadKey });
    if (expanded) {
      setExpanded(false);
    }
  }
  const isExpanded = props.maximized && expanded;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors expansion state into a ref read by the external reveal subscription
  useEffect(() => {
    expandedRef.current = isExpanded;
  }, [isExpanded]);

  const scheduleFocusComposer = useEffectEvent(() => {
    const view = pillRef.current?.ownerDocument.defaultView ?? window;
    const previous = pendingFocusRafRef.current;
    if (previous !== null) {
      previous.view.cancelAnimationFrame(previous.id);
    }
    const id = view.requestAnimationFrame(() => {
      pendingFocusRafRef.current = null;
      props.onFocusComposer();
    });
    pendingFocusRafRef.current = { view, id };
  });

  const setExpandedState = (next: boolean) => {
    expandedRef.current = next;
    setExpanded(next);
  };

  const reveal = useEffectEvent((): boolean => {
    if (!props.maximized) return false;
    const wasCollapsed = !expandedRef.current;
    setExpandedState(true);
    scheduleFocusComposer();
    return wasCollapsed;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to external Add-to-Chat and focus-composer reveal requests while maximized and cancels queued focus rAF on exit or unmount
  useEffect(() => {
    const cancelPendingFocus = () => {
      const pending = pendingFocusRafRef.current;
      if (pending !== null) {
        pending.view.cancelAnimationFrame(pending.id);
        pendingFocusRafRef.current = null;
      }
    };
    if (!props.maximized) {
      cancelPendingFocus();
      return;
    }
    const unsubscribe = subscribeFloatingComposerReveal(props.threadKey, {
      isCollapsed: () => !expandedRef.current,
      reveal: () => reveal(),
    });
    return () => {
      unsubscribe();
      cancelPendingFocus();
    };
  }, [props.maximized, props.threadKey]);

  useThreadContextDrop(pillRef, props.environmentId, props.threadKey, (refs) => {
    if (!props.maximized) return;
    setExpandedState(true);
    props.onDropThreadContexts(refs);
    scheduleFocusComposer();
  });

  return (
    <div
      data-floating-maximized-composer={props.maximized ? "true" : undefined}
      onKeyDown={(event) => {
        if (!isExpanded || event.key !== "Escape" || event.defaultPrevented) return;
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.target instanceof Node && !event.currentTarget.contains(event.target)) return;
        const doc = event.currentTarget.ownerDocument;
        if (doc.querySelector(FLOATING_ESCAPE_LAYER) !== null) return;
        event.preventDefault();
        event.stopPropagation();
        setExpandedState(false);
      }}
      className={
        props.maximized
          ? "pointer-events-none flex w-full flex-col items-center px-3 sm:px-6"
          : "contents"
      }
    >
      {/* Keep children in one stable wrapper tree across maximize and expand/collapse so ChatComposer never unmounts. */}
      <div
        {...(props.maximized ? workspaceAreaProps("composer", 2) : {})}
        data-workspace-unavailable={props.maximized && !isExpanded ? "true" : undefined}
        aria-hidden={props.maximized && !isExpanded ? true : undefined}
        className={
          props.maximized
            ? cn(
                isExpanded
                  ? "pointer-events-auto flex max-h-[min(70vh,calc(100vh-5rem))] w-full max-w-3xl flex-col rounded-2xl border border-border/80 bg-background/95 shadow-2xl ring-1 ring-black/5 backdrop-blur-md dark:ring-white/10"
                  : "hidden",
              )
            : "contents"
        }
      >
        {props.maximized ? (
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
              <FloatingComposerContextBadge draftTargetKey={props.draftTargetKey} />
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
        ) : null}
        <div className={props.maximized ? "min-h-0 px-2 pb-2 pt-1.5" : "contents"}>
          {props.children}
        </div>
      </div>
      <button
        ref={pillRef}
        type="button"
        onClick={reveal}
        {...(props.maximized ? threadContextDropTargetProps() : {})}
        className={cn(
          !props.maximized || isExpanded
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
        {props.maximized && !isExpanded ? (
          <>
            <CollapsedComposerPromptPreview draftTargetKey={props.draftTargetKey} />
            <FloatingComposerContextBadge draftTargetKey={props.draftTargetKey} />
          </>
        ) : null}
      </button>
    </div>
  );
}
