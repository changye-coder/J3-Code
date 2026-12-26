import {
  buildComposerMentionUserSignals,
  collectComposerMentionPriorityPaths,
  EMPTY_COMPOSER_FILE_MENTIONS_STATE,
} from "@t3tools/client-runtime/state/composer-file-mentions";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ResolvedKeybindingsConfig } from "@t3tools/contracts/keybindings";
import type { ProjectEntry } from "@t3tools/contracts/project";
import { rankComposerFileEntries } from "@t3tools/shared/composerFileMentions";
import { serializeComposerFileLink } from "@t3tools/shared/composerTrigger";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import {
  COMPOSER_FILE_MENTIONS_STORAGE_KEY,
  useComposerFileMentionsStore,
  useWorkspaceComposerFileMentions,
} from "../../composerFileMentionsStore";
import {
  detectComposerTrigger,
  extendReplacementRangeForTrailingSpace,
  replaceTextRange,
} from "../../composer-logic";
import { shortcutLabelForCommand } from "../../keybindings";
import { basenameOfPath } from "../../pierre-icons";
import { useRightPanelStore } from "../../rightPanelStore";
import { ComposerCommandMenu, type ComposerCommandItem } from "./ComposerCommandMenu";
import { composerCommandKeyHandler } from "./composerCommandKey";
import { useComposerTriggerState } from "./useComposerTriggerState";

const ENV_A = EnvironmentId.make("test-env-a");
const ENV_B = EnvironmentId.make("test-env-b");
const THREAD_A = ThreadId.make("test-thread-a");
const CWD_A = "/isolated/workspace-a";
const CWD_B = "/isolated/workspace-b";
const NOW_MS = 1_750_000_000_000;

const PIN_KEYBINDINGS: ResolvedKeybindingsConfig = [
  {
    command: "thread.pin",
    shortcut: {
      key: "p",
      metaKey: false,
      ctrlKey: false,
      shiftKey: true,
      altKey: true,
      modKey: false,
    },
  },
];

const FIXTURE_ENTRIES: ReadonlyArray<ProjectEntry> = [
  { path: "src/index.ts", kind: "file", modifiedAtMs: NOW_MS - 1_000 },
  { path: "docs/user-opened.md", kind: "file", modifiedAtMs: NOW_MS - 3 * 86_400_000 },
  { path: "results/q1-metrics.csv", kind: "file", modifiedAtMs: NOW_MS - 2 * 86_400_000 },
  { path: ".plans/j3-progress.md", kind: "file", ignored: true, modifiedAtMs: NOW_MS - 60_000 },
  { path: "notes/pinned-brief.md", kind: "file", modifiedAtMs: NOW_MS - 15 * 86_400_000 },
];

function setupIsolatedStorage() {
  window.localStorage.removeItem(COMPOSER_FILE_MENTIONS_STORAGE_KEY);
  useComposerFileMentionsStore.setState({ ...EMPTY_COMPOSER_FILE_MENTIONS_STATE });
  useRightPanelStore.setState({ byThreadKey: {}, lastUserOpenedFile: null });
}

function MentionMenuHarness(props: {
  readonly environmentId?: EnvironmentId;
  readonly cwd?: string;
  readonly entries?: ReadonlyArray<ProjectEntry>;
  readonly missingPriorityPaths?: ReadonlyArray<string>;
}) {
  const environmentId = props.environmentId ?? ENV_A;
  const cwd = props.cwd ?? CWD_A;
  const entries = props.entries ?? FIXTURE_ENTRIES;
  const missingPriorityPaths = props.missingPriorityPaths ?? [];

  const [prompt, setPrompt] = useState("");
  const promptRef = useRef("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  const { trigger, setTrigger, resolveTrigger, dismissTrigger } = useComposerTriggerState(
    () => null,
  );
  const scope = { environmentId, cwd };
  const mentionState = useWorkspaceComposerFileMentions(scope);

  useEffect(() => {
    if (missingPriorityPaths.length === 0) return;
    useComposerFileMentionsStore
      .getState()
      .pruneMissingPaths({ environmentId, cwd }, missingPriorityPaths);
  }, [cwd, environmentId, missingPriorityPaths]);

  useEffect(() => {
    let lastSeq = useRightPanelStore.getState().lastUserOpenedFile?.sequence ?? 0;
    return useRightPanelStore.subscribe((state) => {
      const event = state.lastUserOpenedFile;
      if (!event || event.sequence === lastSeq) return;
      lastSeq = event.sequence;
      useComposerFileMentionsStore
        .getState()
        .recordOpenedFile({ environmentId, cwd }, event.relativePath);
    });
  }, [cwd, environmentId]);

  const signals = buildComposerMentionUserSignals(mentionState);
  const query = trigger?.kind === "path" ? trigger.query : "";
  const rankedFiles =
    trigger?.kind === "path"
      ? rankComposerFileEntries(entries, { query, signals, nowMs: NOW_MS })
      : [];

  const threadMatches: ComposerCommandItem[] =
    trigger?.kind === "path" && query.trim().toLowerCase().includes("release")
      ? [
          {
            id: "thread:test:release",
            type: "thread",
            thread: { environmentId, threadId: ThreadId.make("thread-release") },
            label: "Release planning",
            description: "Thread",
          },
        ]
      : [];

  const items: ComposerCommandItem[] =
    trigger?.kind === "path"
      ? [
          ...threadMatches,
          ...rankedFiles.map((entry) => ({
            id: `path:${entry.kind}:${entry.path}`,
            type: "path" as const,
            path: entry.path,
            pathKind: entry.kind,
            searchTarget: { environmentId, cwd, query: query.trim() },
            label: basenameOfPath(entry.path),
            description: entry.path.slice(0, Math.max(0, entry.path.lastIndexOf("/"))),
            pinnable: true,
            pinned: signals.pinned?.has(entry.path) === true,
            isWorkspaceEntry: true,
          })),
        ]
      : [];

  const effectiveActiveId = items.some((item) => item.id === activeItemId)
    ? activeItemId
    : (items[0]?.id ?? null);
  const activeItem = items.find((item) => item.id === effectiveActiveId) ?? null;

  const itemsRef = useRef<ComposerCommandItem[]>(items);
  const activeItemRef = useRef<ComposerCommandItem | null>(activeItem);
  useLayoutEffect(() => {
    itemsRef.current = items;
    activeItemRef.current = activeItem;
  });

  const onTogglePin = (item: Extract<ComposerCommandItem, { type: "path" }>) => {
    useComposerFileMentionsStore
      .getState()
      .togglePin(scope, { path: item.path, kind: item.pathKind });
  };

  const onSelect = (item: ComposerCommandItem) => {
    if (!trigger) return;
    if (item.type === "path") {
      const replacement = `${serializeComposerFileLink(item.path)} `;
      const end = extendReplacementRangeForTrailingSpace(
        promptRef.current,
        trigger.rangeEnd,
        replacement,
      );
      const replaced = replaceTextRange(promptRef.current, trigger.rangeStart, end, replacement);
      promptRef.current = replaced.text;
      setPrompt(replaced.text);
      setTrigger(null);
      setActiveItemId(null);
      if (item.isWorkspaceEntry) {
        useComposerFileMentionsStore
          .getState()
          .recordManualMention(scope, { path: item.path, kind: item.pathKind });
      }
      return;
    }
    if (item.type === "thread") {
      const replaced = replaceTextRange(
        promptRef.current,
        trigger.rangeStart,
        trigger.rangeEnd,
        `[${item.label}] `,
      );
      promptRef.current = replaced.text;
      setPrompt(replaced.text);
      setTrigger(null);
      setActiveItemId(null);
    }
  };

  const nudge = (key: "ArrowDown" | "ArrowUp") => {
    if (items.length === 0) return;
    const currentIndex = items.findIndex((item) => item.id === effectiveActiveId);
    const nextIndex =
      currentIndex < 0
        ? 0
        : key === "ArrowDown"
          ? (currentIndex + 1) % items.length
          : (currentIndex - 1 + items.length) % items.length;
    setActiveItemId(items[nextIndex]?.id ?? null);
  };

  const handleComposerKeyDown = (key: string, event: KeyboardEvent) =>
    composerCommandKeyHandler({
      keybindings: PIN_KEYBINDINGS,
      getShortcutContext: () => ({
        terminalFocus: false,
        terminalOpen: false,
        previewFocus: false,
        previewOpen: false,
        modelPickerOpen: false,
        isWeb: true,
        isDesktop: false,
      }),
      sendShortcut: "enter",
      composerRichTextEnabled: false,
      routeKind: "server",
      phase: "ready",
      canSteer: false,
      followUpBehavior: "queue",
      hasSoftwareKeyboard: false,
      isSoftwareKeyboardOpen: false,
      isLiteralPendingAnswer: false,
      readPromptHistory: () => ({ entries: [], earlier: null }),
      canRecallPromptHistory: () => false,
      pendingPromptHistoryRef: { current: null },
      promptHistoryPositionRef: { current: null },
      composerDraftTarget: { environmentId, threadId: THREAD_A },
      promptRef,
      composerEditorRef: { current: null },
      composerMenuItemsRef: itemsRef,
      activeComposerMenuItemRef: activeItemRef,
      setComposerDraftPrompt: vi.fn(),
      setComposerDraftThreadContexts: vi.fn(),
      setComposerDraftEnvironmentContexts: vi.fn(),
      setComposerCursor: vi.fn(),
      setComposerTrigger: setTrigger,
      setComposerHighlightedItemId: setActiveItemId,
      dismissComposerTrigger: dismissTrigger,
      nudgeComposerMenuHighlight: nudge,
      onSelectComposerItem: onSelect,
      onTogglePinComposerItem: onTogglePin,
      resolveActiveComposerTrigger: () => ({
        trigger: resolveTrigger(
          promptRef.current,
          inputRef.current?.selectionStart ?? promptRef.current.length,
        ),
      }),
      readComposerSnapshot: () => ({ value: promptRef.current }),
      applyPromptReplacement: () => false,
      submitComposer: vi.fn(),
      promptSuggestion: null,
      dismissPromptSuggestion: vi.fn(),
    })(key, event);

  const composerFormRef = useRef<HTMLFormElement | null>(null);

  return (
    <div className="mx-auto flex w-[540px] flex-col gap-3 p-6">
      {trigger !== null ? (
        <ComposerCommandMenu
          listId="mention-test-list"
          composerFormRef={composerFormRef}
          items={items}
          resolvedTheme="light"
          isLoading={false}
          triggerKind={trigger.kind}
          activeItemId={effectiveActiveId}
          pinShortcutLabel={shortcutLabelForCommand(PIN_KEYBINDINGS, "thread.pin")}
          onHighlightedItemChange={setActiveItemId}
          onSelect={onSelect}
          onTogglePin={onTogglePin}
          onDismiss={() => dismissTrigger(trigger)}
        />
      ) : null}
      <textarea
        ref={inputRef}
        aria-label="Composer prompt"
        role="combobox"
        aria-expanded={trigger !== null}
        aria-controls={trigger !== null ? "mention-test-list" : undefined}
        className="min-h-20 w-full rounded-xl border border-border bg-background p-3 text-sm"
        value={prompt}
        onChange={(event) => {
          const nextValue = event.target.value;
          const cursor = event.target.selectionStart ?? nextValue.length;
          promptRef.current = nextValue;
          setPrompt(nextValue);
          setTrigger(detectComposerTrigger(nextValue, cursor));
        }}
        onKeyDown={(event) => {
          if (handleComposerKeyDown(event.key, event.nativeEvent)) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      />
      <output data-testid="priority-paths">
        {collectComposerMentionPriorityPaths(mentionState).join(",")}
      </output>
    </div>
  );
}

const getOptionIds = () =>
  Array.from(document.querySelectorAll<HTMLElement>("[data-composer-item-id]"), (el) =>
    el.getAttribute("data-composer-item-id"),
  );

it("preserves @ triggers, searches gitignored local docs, inserts original markdown file link, and keeps other candidates accessible", async () => {
  setupIsolatedStorage();
  await using screen = await render(<MentionMenuHarness />);
  const input = screen.getByRole("combobox", { name: "Composer prompt" });

  // Email address must not trigger the @ menu.
  await userEvent.click(input);
  await userEvent.type(input, "user@example.com");
  expect(document.querySelector('[data-composer-command-drawer="true"]')).toBeNull();

  // Chinese without space must not trigger; Chinese followed by space + @j3-pr opens menu.
  await userEvent.clear(input);
  await userEvent.type(input, "请看@j3-pr");
  expect(document.querySelector('[data-composer-command-drawer="true"]')).toBeNull();

  await userEvent.clear(input);
  await userEvent.type(input, "请看 @j3-pr");
  await expect.poll(getOptionIds).toEqual(["path:file:.plans/j3-progress.md"]);

  // Enter inserts the original file link semantics and records manual mention.
  await userEvent.keyboard("{Enter}");
  await expect.element(input).toHaveValue("请看 [j3-progress.md](.plans/j3-progress.md) ");
  await expect
    .element(screen.getByTestId("priority-paths"))
    .toHaveTextContent(".plans/j3-progress.md");

  // Multi-segment query finds .plans/j3-progress.md cleanly.
  await userEvent.type(input, "@plans/j3");
  await expect.poll(getOptionIds).toEqual(["path:file:.plans/j3-progress.md"]);
  await userEvent.keyboard("{Escape}");

  // Non-file candidates (threads) remain accessible when query matches.
  await userEvent.clear(input);
  await userEvent.type(input, "@release");
  await expect.poll(getOptionIds).toEqual(["thread:test:release"]);
});

it("pins and unpins via click and keyboard, persists across remount with workspace/env isolation, and prunes invalid paths", async () => {
  setupIsolatedStorage();
  {
    await using screen = await render(<MentionMenuHarness />);
    const input = screen.getByRole("combobox", { name: "Composer prompt" });
    await userEvent.click(input);
    await userEvent.type(input, "@");

    // Empty @ ranks recent docs/results ahead of source.
    await expect
      .poll(getOptionIds)
      .toEqual([
        "path:file:.plans/j3-progress.md",
        "path:file:results/q1-metrics.csv",
        "path:file:docs/user-opened.md",
        "path:file:notes/pinned-brief.md",
        "path:file:src/index.ts",
      ]);

    // Click pin on notes/pinned-brief.md -> stays open, does not insert link, moves to top.
    const pinBrief = document.querySelector<HTMLButtonElement>(
      'button[title^="Pin pinned-brief.md"]',
    );
    expect(pinBrief).not.toBeNull();
    await userEvent.click(pinBrief!);
    await expect.element(input).toHaveValue("@");
    await expect.poll(() => getOptionIds()[0]).toBe("path:file:notes/pinned-brief.md");
    expect(
      document
        .querySelector('[data-composer-item-id="path:file:notes/pinned-brief.md"]')
        ?.getAttribute("data-composer-item-pinned"),
    ).toBe("true");

    // Keyboard pin shortcut toggles pin on highlighted row without inserting.
    await userEvent.keyboard("{ArrowDown}{Alt>}{Shift>}p{/Shift}{/Alt}");
    await expect.element(input).toHaveValue("@");
    await expect
      .poll(() => getOptionIds().slice(0, 2))
      .toEqual(["path:file:.plans/j3-progress.md", "path:file:notes/pinned-brief.md"]);
  }

  // Remount simulates reload: persisted pins restore in the same environment + workspace.
  {
    await using screen = await render(<MentionMenuHarness />);
    const input = screen.getByRole("combobox", { name: "Composer prompt" });
    await userEvent.click(input);
    await userEvent.type(input, "@");
    await expect
      .poll(() => getOptionIds().slice(0, 2))
      .toEqual(["path:file:.plans/j3-progress.md", "path:file:notes/pinned-brief.md"]);

    // Keyboard unpin removes the pin cleanly.
    await userEvent.keyboard("{Alt>}{Shift>}p{/Shift}{/Alt}");
    await expect.poll(() => getOptionIds()[0]).toBe("path:file:notes/pinned-brief.md");
  }

  // Different workspace on same environment is strictly isolated.
  {
    await using screen = await render(<MentionMenuHarness cwd={CWD_B} />);
    await expect.element(screen.getByTestId("priority-paths")).toHaveTextContent("");
  }

  // Same workspace path on a different environment is strictly isolated.
  {
    await using screen = await render(<MentionMenuHarness environmentId={ENV_B} cwd={CWD_A} />);
    await expect.element(screen.getByTestId("priority-paths")).toHaveTextContent("");
  }

  // Server-reported missing priority paths are pruned from persisted state.
  {
    await using screen = await render(
      <MentionMenuHarness missingPriorityPaths={["notes/pinned-brief.md"]} />,
    );
    await expect.element(screen.getByTestId("priority-paths")).toHaveTextContent("");
  }
});

it("orders empty @ by pinned > recent manual mention > user opened > recent docs/results > source and ignores agent reveals", async () => {
  setupIsolatedStorage();
  await using screen = await render(<MentionMenuHarness />);
  const input = screen.getByRole("combobox", { name: "Composer prompt" });

  // User actively opens docs/user-opened.md via rightPanelStore.openFile.
  const threadRef = { environmentId: ENV_A, threadId: THREAD_A };
  useRightPanelStore.getState().openFile(threadRef, "docs/user-opened.md");

  // Agent revealSurface must NOT record src/index.ts into personal usage.
  useRightPanelStore.getState().revealSurface(threadRef, "file:src/index.ts");

  // User manually mentions results/q1-metrics.csv via @ menu.
  await userEvent.click(input);
  await userEvent.type(input, "@q1-metrics");
  await expect.poll(getOptionIds).toEqual(["path:file:results/q1-metrics.csv"]);
  await userEvent.keyboard("{Enter}");

  // User pins notes/pinned-brief.md.
  await userEvent.type(input, "@pinned-brief");
  await expect.poll(getOptionIds).toEqual(["path:file:notes/pinned-brief.md"]);
  await userEvent.keyboard("{Alt>}{Shift>}p{/Shift}{/Alt}");
  await userEvent.keyboard("{Escape}");

  // Empty @ now reflects exact tier order: pinned > recent mention > user opened > recent doc > source.
  await userEvent.clear(input);
  await userEvent.type(input, "@");
  await expect
    .poll(getOptionIds)
    .toEqual([
      "path:file:notes/pinned-brief.md",
      "path:file:results/q1-metrics.csv",
      "path:file:docs/user-opened.md",
      "path:file:.plans/j3-progress.md",
      "path:file:src/index.ts",
    ]);
});
