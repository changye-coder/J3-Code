import { formatProviderSkillDisplayName } from "@t3tools/shared/inlineSkills";
import type { ComposerPathSearchTarget } from "@t3tools/client-runtime/state/threads";
import {
  resolveProviderSkillSourceKind,
  type ProviderSkillSourceKind,
} from "@t3tools/client-runtime/providerSkills";
import {
  getSlashCommandSourceCopy,
  type SlashCommandSourceKind,
} from "@t3tools/client-runtime/slash-command-presentation";
import type { CustomCommand } from "@t3tools/client-runtime/state/composer-custom-commands";
import {
  getSkillSourceCopy,
  type ProviderSkillPresentation,
} from "@t3tools/client-runtime/skill-presentation";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { PullRequestContextMetadata } from "@t3tools/contracts/composerContext";
import type { EnvironmentMachineKind, ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ProjectEntry } from "@t3tools/contracts/project";
import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProviderSkill, ServerProviderSlashCommand } from "@t3tools/contracts/server";
import {
  BlocksIcon,
  FolderIcon,
  MessagesSquareIcon,
  PackageIcon,
  PlusIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
  TerminalIcon,
  UserRoundIcon,
  type LucideIcon,
} from "lucide-react";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import {
  memo,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";

import { type ComposerSlashCommand, type ComposerTriggerKind } from "../../composer-logic";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Command, CommandGroup, CommandItem, CommandList } from "../ui/command";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { ProjectPinButton } from "../ProjectPinButton";
import { PierreEntryIcon } from "./PierreEntryIcon";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { ComposerBanner } from "./ComposerBanner";
import { resolvePullRequestState } from "../pullRequest/pullRequestPresentation";

export type ComposerCommandItem =
  | {
      id: string;
      type: "path";
      path: string;
      pathKind: ProjectEntry["kind"];
      searchTarget: ComposerPathSearchTarget;
      label: string;
      description: string;
      pinnable?: boolean;
      pinned?: boolean;
      isWorkspaceEntry?: boolean;
    }
  | {
      id: string;
      type: "slash-command";
      command: ComposerSlashCommand;
      sourceKind?: SlashCommandSourceKind | undefined;
      aliases?: ReadonlyArray<string> | undefined;
      label: string;
      description: string;
    }
  | {
      id: string;
      type: "provider-slash-command";
      provider: ProviderDriverKind;
      providerDisplayName?: string | null | undefined;
      sourceKind?: SlashCommandSourceKind | undefined;
      aliases?: ReadonlyArray<string> | undefined;
      command: ServerProviderSlashCommand;
      label: string;
      description: string;
    }
  | {
      id: string;
      type: "custom-command";
      command: CustomCommand;
      sourceKind: "custom-project" | "custom-personal";
      label: string;
      parameterHint?: string | undefined;
      description: string;
    }
  | {
      id: string;
      type: "skill";
      provider: ProviderDriverKind;
      skill: ServerProviderSkill;
      presentation?: ProviderSkillPresentation;
      label: string;
      description: string;
    }
  | {
      id: string;
      type: "pull-request";
      pullRequest: PullRequestContextMetadata;
      label: string;
      description: string;
    }
  | {
      id: string;
      type: "thread";
      thread: ScopedThreadRef;
      label: string;
      description: string;
    }
  | {
      id: string;
      type: "environment";
      environmentId: EnvironmentId;
      machine: EnvironmentMachineKind;
      label: string;
      description: string;
    }
  | {
      id: string;
      type: "model";
      instanceId: ProviderInstanceId;
      model: string;
      driverKind: ProviderDriverKind;
      providerDisplayName: string;
      acpRegistryAgentId: string | undefined;
      acpRegistryIconUrl: string | undefined;
      label: string;
      description: string;
    };

const HIDDEN_BY_MODAL = '[aria-hidden="true"], [inert]';

function isOwnFocusTarget(list: HTMLElement, listId: string, node: EventTarget | null) {
  return (
    node instanceof Element &&
    (list.contains(node) || node.closest(`[aria-controls="${CSS.escape(listId)}"]`) !== null)
  );
}

export const ComposerCommandMenu = memo(function ComposerCommandMenu(props: {
  listId: string;
  composerFormRef: RefObject<HTMLFormElement | null>;
  items: ComposerCommandItem[];
  resolvedTheme: "light" | "dark";
  isLoading: boolean;
  triggerKind: ComposerTriggerKind | null;
  emptyStateText?: string;
  activeItemId: string | null;
  pinShortcutLabel?: string | null | undefined;
  hiddenSkillCount?: number | undefined;
  onHighlightedItemChange: (itemId: string | null) => void;
  onSelect: (item: ComposerCommandItem) => void;
  onTogglePin?: ((item: Extract<ComposerCommandItem, { type: "path" }>) => void) | undefined;
  onManageSkills?: ((initialTab?: "list" | "create" | "import") => void) | undefined;
  onManageCustomCommands?: ((initialMode?: "list" | "create") => void) | undefined;
  onDismiss: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const listRef = useRef<HTMLDivElement>(null);
  const highlightScrollTopRef = useRef<number | null>(null);
  const pointerHighlightedItemIdRef = useRef<string | null>(null);
  const previousActiveItemIdRef = useRef(props.activeItemId);
  const previousListIdRef = useRef<string | null>(null);
  const [descriptionDismissed, setDescriptionDismissed] = useState(false);
  const [highlightedItemId, setHighlightedItemId] = useState(props.activeItemId);
  if (highlightedItemId !== props.activeItemId) {
    setHighlightedItemId(props.activeItemId);
    setDescriptionDismissed(false);
  }

  const { onHighlightedItemChange } = props;
  const onPointerHighlight = (itemId: string) => {
    pointerHighlightedItemIdRef.current = itemId;
    onHighlightedItemChange(itemId);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the highlighted menu item's DOM node into view
  useLayoutEffect(() => {
    const pointerHighlightedItemId = pointerHighlightedItemIdRef.current;
    pointerHighlightedItemIdRef.current = null;
    if (!props.activeItemId || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(
      `[data-composer-item-id="${CSS.escape(props.activeItemId)}"]`,
    );
    if (pointerHighlightedItemId !== props.activeItemId) {
      el?.scrollIntoView({ block: "nearest" });
    }
    highlightScrollTopRef.current =
      el?.closest('[data-slot="scroll-area-viewport"]')?.scrollTop ?? null;
  }, [props.activeItemId]);

  // Passive so the editor has published aria-controls for the new highlight in its own layout effect.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a highlight that arrives while focus is elsewhere keeps its tooltip closed
  useEffect(() => {
    const list = listRef.current;
    const arrived =
      previousActiveItemIdRef.current === null || previousListIdRef.current !== props.listId;
    previousActiveItemIdRef.current = props.activeItemId;
    previousListIdRef.current = props.listId;
    if (!arrived || !props.activeItemId || !list) return;
    if (!isOwnFocusTarget(list, props.listId, list.ownerDocument.activeElement)) {
      setDescriptionDismissed(true);
    }
  }, [props.activeItemId, props.listId]);

  const onOutsidePointerDown = useEffectEvent((event: PointerEvent) => {
    const path = event.composedPath();
    const list = listRef.current;
    const composerForm = props.composerFormRef.current;
    if ((list && path.includes(list)) || (composerForm && path.includes(composerForm))) return;
    props.onDismiss();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the portaled tooltip on modal/focus loss and dismisses the drawer on outside pointer down
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const doc = list.ownerDocument;
    const isOwn = (node: EventTarget | null) => isOwnFocusTarget(list, props.listId, node);
    const ac = new AbortController();
    const onPointerDown = (event: PointerEvent) => onOutsidePointerDown(event);
    const onFocusIn = (event: FocusEvent) => {
      if (!isOwn(event.target) || list.closest(HIDDEN_BY_MODAL)) return;
      const vp = list.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]');
      if (!vp || vp.scrollTop === highlightScrollTopRef.current) setDescriptionDismissed(false);
    };
    const onFocusOut = (event: FocusEvent) => {
      if (isOwn(event.target) && !isOwn(event.relatedTarget)) setDescriptionDismissed(true);
    };
    const observer = new MutationObserver(() => {
      if (list.closest(HIDDEN_BY_MODAL)) setDescriptionDismissed(true);
    });
    observer.observe(doc.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-hidden", "inert"],
    });
    doc.addEventListener("pointerdown", onPointerDown, { capture: true, signal: ac.signal });
    doc.addEventListener("focusin", onFocusIn, { capture: true, signal: ac.signal });
    doc.addEventListener("focusout", onFocusOut, { capture: true, signal: ac.signal });
    return () => {
      observer.disconnect();
      ac.abort();
    };
  }, [props.listId]);

  return (
    <Command
      autoHighlight={false}
      mode="none"
      onItemHighlighted={(highlightedValue, { reason }) => {
        const itemId = typeof highlightedValue === "string" ? highlightedValue : null;
        if (reason === "pointer" && itemId !== null && itemId !== props.activeItemId) {
          onPointerHighlight(itemId);
          return;
        }
        pointerHighlightedItemIdRef.current = null;
        props.onHighlightedItemChange(itemId);
      }}
    >
      <ComposerBanner.Surface
        ref={listRef}
        className="flex min-h-0 w-full flex-col **:data-[slot=scroll-area-scrollbar]:data-[orientation=vertical]:my-4"
        data-composer-command-drawer="true"
        onScrollCapture={(event) => {
          // Keeping the highlighted row in view must not close the tooltip it just opened.
          if (
            event.target instanceof HTMLElement &&
            event.target.scrollTop === highlightScrollTopRef.current
          ) {
            return;
          }
          setDescriptionDismissed(true);
        }}
      >
        {props.items.length > 0 ? (
          <CommandList
            id={props.listId}
            aria-label={
              props.triggerKind ? m(LISTBOX_LABEL_BY_TRIGGER[props.triggerKind]) : undefined
            }
            className="min-h-0"
            scrollAreaClassName="max-h-72"
          >
            <CommandGroup>
              {props.items.map((item) => (
                <ComposerCommandMenuItem
                  key={item.id}
                  optionId={composerSuggestionOptionId(props.listId, item.id)}
                  item={item}
                  triggerKind={props.triggerKind}
                  resolvedTheme={props.resolvedTheme}
                  isActive={props.activeItemId === item.id}
                  descriptionDismissed={props.activeItemId === item.id && descriptionDismissed}
                  pinShortcutLabel={props.pinShortcutLabel}
                  onDescriptionDismissedChange={setDescriptionDismissed}
                  onPointerHighlight={onPointerHighlight}
                  onSelect={props.onSelect}
                  onTogglePin={props.onTogglePin}
                />
              ))}
            </CommandGroup>
          </CommandList>
        ) : (
          <div className="px-5 py-3.5">
            <p className="text-secondary-label text-xs">
              {props.isLoading
                ? props.triggerKind === "skill"
                  ? gt`Searching workspace skills...`
                  : props.triggerKind === "slash-command"
                    ? gt`Loading commands...`
                    : props.triggerKind === "pull-request"
                      ? gt`Finding pull request...`
                      : gt`Searching workspace files...`
                : (props.emptyStateText ??
                  (props.triggerKind === "skill"
                    ? gt`No skills found. Try / to browse provider commands.`
                    : props.triggerKind === "path"
                      ? gt`No matching files or folders.`
                      : gt`No matching command.`))}
            </p>
          </div>
        )}
        {props.triggerKind === "slash-command" && props.onManageCustomCommands ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 px-3 py-1.5">
            <span className="truncate text-secondary-label text-xs">
              <T>Search by English command name</T>
            </span>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => props.onManageCustomCommands?.("create")}
              >
                <PlusIcon aria-hidden="true" />
                <T>New command</T>
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => props.onManageCustomCommands?.("list")}
              >
                <SlidersHorizontalIcon aria-hidden="true" />
                <T>Manage commands</T>
              </Button>
            </div>
          </div>
        ) : null}
        {props.triggerKind === "skill" && props.onManageSkills ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 px-3 py-1.5">
            <span className="truncate text-secondary-label text-xs">
              {(props.hiddenSkillCount ?? 0) > 0 ? (
                <T>
                  <Var>{props.hiddenSkillCount}</Var> hidden
                </T>
              ) : (
                <T>Search by localized name or $id</T>
              )}
            </span>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => props.onManageSkills?.("create")}
              >
                <PlusIcon aria-hidden="true" />
                <T>New skill</T>
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => props.onManageSkills?.("list")}
              >
                <SlidersHorizontalIcon aria-hidden="true" />
                <T>Manage skills</T>
              </Button>
            </div>
          </div>
        ) : null}
      </ComposerBanner.Surface>
    </Command>
  );
});

const ComposerCommandMenuItem = memo(function ComposerCommandMenuItem(props: {
  optionId: string;
  item: ComposerCommandItem;
  triggerKind: ComposerTriggerKind | null;
  resolvedTheme: "light" | "dark";
  isActive: boolean;
  descriptionDismissed: boolean;
  pinShortcutLabel?: string | null | undefined;
  onDescriptionDismissedChange: (dismissed: boolean) => void;
  onPointerHighlight: (itemId: string) => void;
  onSelect: (item: ComposerCommandItem) => void;
  onTogglePin?: ((item: Extract<ComposerCommandItem, { type: "path" }>) => void) | undefined;
}) {
  const m = useMessages();
  const skillSourceKind =
    props.item.type === "skill" ? resolveProviderSkillSourceKind(props.item.skill) : null;
  const slashSourceKind: SlashCommandSourceKind | null =
    props.item.type === "slash-command"
      ? (props.item.sourceKind ?? "builtin")
      : props.item.type === "provider-slash-command"
        ? (props.item.sourceKind ?? "provider")
        : props.item.type === "custom-command"
          ? props.item.sourceKind
          : null;
  const isSlashSkill =
    props.triggerKind === "slash-command" && props.item.type === "skill" ? props.item.skill : null;
  const pullRequestPresentation =
    props.item.type === "pull-request" ? resolvePullRequestState(props.item.pullRequest, m) : null;
  const descriptionRef = useRef<HTMLSpanElement>(null);
  const [descriptionTruncated, setDescriptionTruncated] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the rendered description so only cut-off text gets a tooltip
  useLayoutEffect(() => {
    const description = descriptionRef.current;
    if (!props.isActive || !description) {
      setDescriptionTruncated(false);
      return;
    }
    const measure = () =>
      setDescriptionTruncated(description.scrollWidth > description.clientWidth);
    measure();
    return observeResize(description, measure);
  }, [props.isActive]);

  return (
    <CommandItem
      render={<div id={props.optionId} />}
      aria-selected={props.isActive}
      value={props.item.id}
      data-composer-item-id={props.item.id}
      data-composer-item-pinned={
        props.item.type === "path" && props.item.pinned ? "true" : undefined
      }
      active={props.isActive}
      onMouseMove={() => {
        if (!props.isActive) props.onPointerHighlight(props.item.id);
      }}
      onMouseEnter={() => {
        if (props.isActive) props.onDescriptionDismissedChange(false);
      }}
      onMouseLeave={() => {
        if (props.isActive) props.onDescriptionDismissedChange(true);
      }}
      onMouseDown={(event) => {
        event.preventDefault();
      }}
      onClick={() => {
        props.onSelect(props.item);
      }}
    >
      {props.item.type === "path" ? (
        <PierreEntryIcon
          pathValue={props.item.path}
          kind={props.item.pathKind}
          theme={props.resolvedTheme}
        />
      ) : null}
      {props.item.type === "thread" ? (
        <MessagesSquareIcon aria-hidden="true" className="size-4 shrink-0 text-secondary-label" />
      ) : null}
      {props.item.type === "environment" ? (
        <EnvironmentMachineIcon
          kind={props.item.machine}
          aria-hidden="true"
          className="size-4 shrink-0 text-secondary-label"
        />
      ) : null}
      {props.item.type === "model" ? (
        <ProviderInstanceIcon
          driverKind={props.item.driverKind}
          displayName={props.item.providerDisplayName}
          acpRegistryAgentId={props.item.acpRegistryAgentId}
          acpRegistryIconUrl={props.item.acpRegistryIconUrl}
          className="size-4 shrink-0"
          iconClassName="size-4"
        />
      ) : null}
      {pullRequestPresentation ? (
        <pullRequestPresentation.Icon
          role="img"
          aria-label={pullRequestPresentation.label}
          className={cn("size-4 shrink-0", pullRequestPresentation.toneClassName)}
        />
      ) : null}
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <span className="flex min-w-0 max-w-[48%] shrink-0 items-baseline gap-1.5 truncate font-sans text-xs font-medium">
          {isSlashSkill ? (
            <span className="truncate">
              <span className="text-secondary-label">/skill:</span>
              {props.item.type === "skill" && props.item.presentation
                ? props.item.presentation.title
                : formatProviderSkillDisplayName(isSlashSkill)}
            </span>
          ) : (
            <span className="truncate">{props.item.label}</span>
          )}
          {props.item.type === "skill" && props.item.presentation?.hasOriginalDiff ? (
            <span className="hidden truncate font-mono text-2xs font-normal text-secondary-label/80 sm:inline">
              ${props.item.skill.name}
            </span>
          ) : null}
          {props.item.type === "custom-command" && props.item.parameterHint ? (
            <span className="hidden truncate font-mono text-2xs font-normal text-secondary-label/80 sm:inline">
              {props.item.parameterHint}
            </span>
          ) : null}
        </span>
        <Tooltip open={descriptionTruncated && !props.descriptionDismissed}>
          <TooltipTrigger
            tabIndex={-1}
            render={
              <span
                ref={descriptionRef}
                dir={props.item.type === "path" ? "ltr" : "auto"}
                className="min-w-0 flex-1 truncate text-left text-secondary-label text-xs"
              />
            }
          >
            {props.item.description}
          </TooltipTrigger>
          <TooltipPopup dir={props.item.type === "path" ? "ltr" : undefined}>
            {props.item.description}
          </TooltipPopup>
        </Tooltip>
        {slashSourceKind ? (
          <SlashCommandSourceBadge
            kind={slashSourceKind}
            providerDisplayName={
              props.item.type === "provider-slash-command"
                ? (props.item.providerDisplayName ?? props.item.provider)
                : null
            }
          />
        ) : null}
        {skillSourceKind && props.item.type === "skill" ? (
          <SkillSourceBadge
            kind={skillSourceKind}
            showSkillSuffix={props.triggerKind === "skill"}
            presentation={props.item.presentation}
            rawName={props.item.skill.name}
            path={props.item.skill.path}
          />
        ) : null}
        {props.item.type === "path" && props.item.pinnable && props.onTogglePin ? (
          <ProjectPinButton
            name={props.item.label}
            pinned={props.item.pinned === true}
            active={props.isActive}
            shortcutLabel={props.pinShortcutLabel ?? null}
            onToggle={() => {
              if (props.item.type === "path") {
                props.onTogglePin?.(props.item);
              }
            }}
          />
        ) : null}
      </span>
    </CommandItem>
  );
});

export function composerSuggestionOptionId(listId: string, itemId: string): string {
  // JSON escapes lone UTF-16 surrogates before URI encoding without losing identity.
  return `${listId}-${encodeURIComponent(JSON.stringify(itemId))}`;
}

const LISTBOX_LABEL_BY_TRIGGER: Record<ComposerTriggerKind, string> = {
  path: msg("Files and folders"),
  "pull-request": msg("Pull requests"),
  "slash-command": msg("Commands"),
  skill: msg("Skills"),
};

const SKILL_SOURCE_ICON_BY_KIND: Record<ProviderSkillSourceKind, LucideIcon> = {
  app: BlocksIcon,
  repo: FolderIcon,
  project: FolderIcon,
  personal: UserRoundIcon,
  system: SettingsIcon,
  other: PackageIcon,
};

const SLASH_SOURCE_ICON_BY_KIND: Record<SlashCommandSourceKind, LucideIcon> = {
  builtin: TerminalIcon,
  "custom-project": FolderIcon,
  "custom-personal": UserRoundIcon,
  provider: BlocksIcon,
};

function SlashCommandSourceBadge(props: {
  kind: SlashCommandSourceKind;
  providerDisplayName?: string | null | undefined;
}) {
  const m = useMessages();
  const Icon = SLASH_SOURCE_ICON_BY_KIND[props.kind];
  const copy = getSlashCommandSourceCopy(props.kind, m);
  return (
    <Tooltip>
      <TooltipTrigger
        tabIndex={-1}
        render={<Badge className="ms-auto shrink-0" variant="secondary" />}
      >
        <Icon aria-hidden="true" className="text-current" />
        {copy.badge}
      </TooltipTrigger>
      <TooltipPopup>
        <div className="max-w-72 space-y-1 text-left text-xs">
          <p className="font-medium">{copy.badge}</p>
          <p className="text-secondary-label">{copy.explanation}</p>
          {props.kind === "provider" && props.providerDisplayName ? (
            <p className="text-2xs text-secondary-label">
              <T>
                Provider: <Var>{props.providerDisplayName}</Var>
              </T>
            </p>
          ) : null}
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}

function SkillSourceBadge(props: {
  kind: ProviderSkillSourceKind;
  showSkillSuffix: boolean;
  presentation?: ProviderSkillPresentation | undefined;
  rawName: string;
  path: string;
}) {
  const m = useMessages();
  const Icon = SKILL_SOURCE_ICON_BY_KIND[props.kind];
  const copy = getSkillSourceCopy(props.kind, m);
  const origin = props.presentation?.origin;
  return (
    <Tooltip>
      <TooltipTrigger
        tabIndex={-1}
        render={<Badge className="ms-auto shrink-0" variant="secondary" />}
      >
        <Icon aria-hidden="true" className="text-current" />
        {props.showSkillSuffix ? copy.skillBadge : copy.badge}
      </TooltipTrigger>
      <TooltipPopup>
        <div className="max-w-72 space-y-1 text-left text-xs">
          <p className="font-medium">{copy.skillBadge}</p>
          <p className="text-secondary-label">{copy.explanation}</p>
          <p className="font-mono text-2xs text-secondary-label">${props.rawName}</p>
          {origin?.pluginName ? (
            <p className="text-2xs text-secondary-label">
              <T>
                Plugin: <Var>{origin.pluginName}</Var>
              </T>
            </p>
          ) : null}
          {origin?.providerName ? (
            <p className="text-2xs text-secondary-label">
              <T>
                Provider: <Var>{origin.providerName}</Var>
              </T>
            </p>
          ) : null}
          {!origin?.isVirtualPath ? (
            <p className="break-all font-mono text-2xs text-secondary-label/80">
              {origin?.workspaceRelativePath ?? props.path}
            </p>
          ) : null}
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}
