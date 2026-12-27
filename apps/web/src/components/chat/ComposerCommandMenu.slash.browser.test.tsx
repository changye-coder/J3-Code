import { collectReservedSlashCommandNames } from "@t3tools/client-runtime/slash-command-presentation";
import {
  detectActiveCustomCommandCall,
  EMPTY_COMPOSER_CUSTOM_COMMANDS_STATE,
  expandCustomCommandsInPrompt,
  formatCustomCommandInsertion,
  selectEffectiveCustomCommands,
} from "@t3tools/client-runtime/state/composer-custom-commands";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ServerProviderSkill, ServerProviderSlashCommand } from "@t3tools/contracts/server";
import {
  isClearComposerCommand,
  isSlashCommand,
  parseSideChatCommand,
} from "@t3tools/shared/composerTrigger";
import { USAGE_LIMITS_COMMAND } from "@t3tools/shared/usageLimits";
import { useRef, useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import {
  COMPOSER_CUSTOM_COMMANDS_STORAGE_KEY,
  useComposerCustomCommandsStore,
} from "../../composerCustomCommandsStore";
import {
  detectComposerTrigger,
  extendReplacementRangeForTrailingSpace,
  replaceTextRange,
} from "../../composer-logic";
import { ComposerCommandMenu, type ComposerCommandItem } from "./ComposerCommandMenu";
import { ComposerCustomCommandHint } from "./ComposerCustomCommandHint";
import {
  CustomCommandManagerDialog,
  type CustomCommandManagerMode,
} from "./CustomCommandManagerDialog";
import { useComposerMenuItems } from "./useComposerMenuItems";

const ENV_ID = EnvironmentId.make("test-slash-env");
const CODEX = ProviderDriverKind.make("codex");
const CWD_A = "/isolated/workspace-a";
const CWD_B = "/isolated/workspace-b";

const PROVIDER_SLASH_COMMANDS: ReadonlyArray<ServerProviderSlashCommand> = [
  {
    name: "compact",
    description: "Summarize the conversation and reduce context usage",
  },
  {
    name: "goal",
    description: "Set a goal Codex keeps working toward until it is done",
  },
  USAGE_LIMITS_COMMAND,
  {
    name: "deploy-staging",
    description: "Deploy current branch to staging cluster",
  },
];

const SAMPLE_SKILLS: ReadonlyArray<ServerProviderSkill> = [
  {
    name: "test-t3-app",
    path: `${CWD_A}/.agents/skills/test-t3-app/SKILL.md`,
    enabled: true,
    scope: "repo",
    description: "Verify T3 Code web UI.",
  },
];

function resetCustomCommandsStore() {
  window.localStorage.removeItem(COMPOSER_CUSTOM_COMMANDS_STORAGE_KEY);
  useComposerCustomCommandsStore.setState(EMPTY_COMPOSER_CUSTOM_COMMANDS_STATE);
}

function SlashComposerHarness(props: {
  readonly initialPrompt?: string;
  readonly cwd?: string;
  readonly showSkillsInSlashMenu?: boolean;
  readonly onTurnSent?: (text: string) => void;
  readonly onNativeAction?: (action: string) => void;
}) {
  const cwd = props.cwd ?? CWD_A;
  const [prompt, setPrompt] = useState(props.initialPrompt ?? "");
  const [cursor, setCursor] = useState((props.initialPrompt ?? "").length);
  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  const [managerState, setManagerState] = useState<{
    readonly open: boolean;
    readonly mode: CustomCommandManagerMode;
  }>({ open: false, mode: "list" });
  const [sendError, setSendError] = useState<string | null>(null);

  const customCommandsState = useComposerCustomCommandsStore();
  const trigger = detectComposerTrigger(prompt, cursor);
  const reservedNames = collectReservedSlashCommandNames(PROVIDER_SLASH_COMMANDS);
  const effectiveCustomCommands = selectEffectiveCustomCommands(
    customCommandsState,
    { environmentId: ENV_ID, cwd },
    reservedNames,
  );
  const activeCallHint =
    trigger === null
      ? detectActiveCustomCommandCall({
          text: prompt,
          cursor,
          commands: effectiveCustomCommands,
          reservedNames,
        })
      : null;

  const { items, isLoading, emptyState } = useComposerMenuItems({
    composerTrigger: trigger,
    environmentId: ENV_ID,
    linkedEnvironments: new Map(),
    gitCwd: cwd,
    activeThreadId: null,
    pullRequestProjectId: null,
    pullRequestRepository: null,
    threadPullRequests: undefined,
    sideChatAvailable: true,
    sideChatDisabledReason: null,
    forkAvailable: false,
    secretAvailable: false,
    freshSessionAvailable: true,
    compactSlashCommandAvailable: true,
    selectedProvider: CODEX,
    selectedProviderDisplayName: "Codex",
    selectedProviderSkills: SAMPLE_SKILLS,
    slashCommandAtPromptStart: true,
    selectedProviderSlashCommands: PROVIDER_SLASH_COMMANDS,
    showSkillsInSlashMenu: props.showSkillsInSlashMenu ?? false,
    workspaceSkillsScanning: false,
    questionAttachmentTarget: null,
    modelMentions: { instanceEntries: [], modelOptionsByInstance: new Map() },
  });

  const handleSelect = (item: ComposerCommandItem) => {
    if (!trigger) return;
    if (item.type === "slash-command") {
      if (item.command === "model" || item.command === "clear") {
        const cleared = replaceTextRange(prompt, trigger.rangeStart, trigger.rangeEnd, "");
        setPrompt(cleared.text);
        setCursor(cleared.cursor);
        props.onNativeAction?.(item.command);
        return;
      }
      const next = replaceTextRange(
        prompt,
        trigger.rangeStart,
        trigger.rangeEnd,
        `/${item.command} `,
      );
      setPrompt(next.text);
      setCursor(next.cursor);
      return;
    }
    if (item.type === "custom-command") {
      const { replacement, cursorOffset } = formatCustomCommandInsertion(item.command);
      const rangeEnd = extendReplacementRangeForTrailingSpace(
        prompt,
        trigger.rangeEnd,
        replacement,
      );
      const next = replaceTextRange(prompt, trigger.rangeStart, rangeEnd, replacement);
      setPrompt(next.text);
      setCursor(trigger.rangeStart + cursorOffset);
      return;
    }
    if (item.type === "provider-slash-command") {
      if (item.command.name === USAGE_LIMITS_COMMAND.name) {
        const cleared = replaceTextRange(prompt, trigger.rangeStart, trigger.rangeEnd, "");
        setPrompt(cleared.text);
        setCursor(cleared.cursor);
        props.onNativeAction?.("usage-limits");
        return;
      }
      const next = replaceTextRange(
        prompt,
        trigger.rangeStart,
        trigger.rangeEnd,
        `/${item.command.name} `,
      );
      setPrompt(next.text);
      setCursor(next.cursor);
    }
  };

  const handleSend = () => {
    setSendError(null);
    const trimmed = prompt.trim();
    if (isClearComposerCommand(trimmed)) {
      props.onNativeAction?.("clear-send");
      setPrompt("");
      setCursor(0);
      return;
    }
    const side = parseSideChatCommand(prompt);
    if (side) {
      props.onNativeAction?.(`side:${side.prompt}`);
      setPrompt("");
      setCursor(0);
      return;
    }
    const expanded = expandCustomCommandsInPrompt({
      prompt,
      commands: effectiveCustomCommands,
      reservedNames,
    });
    if (!expanded.ok) {
      setSendError(expanded.error);
      return;
    }
    props.onTurnSent?.(expanded.text);
    setPrompt("");
    setCursor(0);
  };

  const composerFormRef = useRef<HTMLFormElement | null>(null);

  return (
    <div className="mx-auto max-w-2xl space-y-3 p-4">
      {trigger ? (
        <ComposerCommandMenu
          listId="slash-test-list"
          composerFormRef={composerFormRef}
          items={items}
          resolvedTheme="light"
          isLoading={isLoading}
          triggerKind={trigger.kind}
          emptyStateText={emptyState}
          activeItemId={activeItemId ?? items[0]?.id ?? null}
          onHighlightedItemChange={setActiveItemId}
          onSelect={handleSelect}
          onManageCustomCommands={(mode = "list") => setManagerState({ open: true, mode })}
          onDismiss={() => {}}
        />
      ) : null}

      {activeCallHint ? <ComposerCustomCommandHint hint={activeCallHint} /> : null}

      <textarea
        aria-label="Composer prompt"
        value={prompt}
        onChange={(event) => {
          setPrompt(event.target.value);
          setCursor(event.target.selectionStart ?? event.target.value.length);
          setSendError(null);
        }}
        onSelect={(event) => {
          setCursor(event.currentTarget.selectionStart ?? prompt.length);
        }}
      />

      {sendError ? <p role="alert">{sendError}</p> : null}

      <button type="button" onClick={handleSend}>
        Send
      </button>

      <CustomCommandManagerDialog
        open={managerState.open}
        initialMode={managerState.mode}
        environmentId={ENV_ID}
        cwd={cwd}
        projectName="workspace-a"
        providerSlashCommands={PROVIDER_SLASH_COMMANDS}
        onOpenChange={(open) =>
          setManagerState((current) => (current.open === open ? current : { ...current, open }))
        }
        onInsertCommand={(command) => {
          const { replacement, cursorOffset } = formatCustomCommandInsertion(command);
          setPrompt(replacement);
          setCursor(cursorOffset);
        }}
      />
    </div>
  );
}

it("keeps English command names, searches English only, hides skills by default, and preserves unknown provider copy", async () => {
  resetCustomCommandsStore();
  await using screen = await render(<SlashComposerHarness initialPrompt="/" />);

  // Built-in and provider commands appear, while `$` skills are excluded by default.
  await expect.element(screen.getByText("/model")).toBeVisible();
  await expect.element(screen.getByText("/compact")).toBeVisible();
  await expect.element(screen.getByText("/goal")).toBeVisible();
  await expect.element(screen.getByText("/usage-limits")).toBeVisible();
  await expect.element(screen.getByText("Deploy current branch to staging cluster")).toBeVisible();
  expect(document.body.textContent).not.toContain("/skill:test-t3-app");

  // Typing Chinese description text must NOT match commands, and footer actions remain reachable in empty state.
  const input = screen.getByLabelText("Composer prompt");
  await userEvent.clear(input);
  await userEvent.type(input, "/压缩");
  await expect.element(screen.getByText(/No matching command/i)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /New command/i })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /Manage commands/i })).toBeVisible();
});

it("respects explicit showSkillsInSlashMenu=true and supports creating, reordering, inserting, hinting, and one-shot send expansion", async () => {
  resetCustomCommandsStore();
  const onTurnSent = vi.fn();
  const onNativeAction = vi.fn();

  await using screen = await render(
    <SlashComposerHarness
      initialPrompt="/"
      showSkillsInSlashMenu
      onTurnSent={onTurnSent}
      onNativeAction={onNativeAction}
    />,
  );

  // Explicit opt-in includes skills in `/`.
  expect(document.body.textContent).toContain("test-t3-app");

  // Open New command dialog from `/` footer.
  await userEvent.click(screen.getByRole("button", { name: /New command/i }));

  const nameInput = page.getByLabelText(/Command name/i);
  const templateInput = page.getByLabelText(/Prompt template/i);

  // Conflict with active provider command `/compact` is blocked.
  await userEvent.fill(nameInput, "compact");
  await userEvent.fill(templateInput, "test template");
  await userEvent.click(page.getByRole("button", { name: /Create command/i }));
  await expect
    .element(page.getByRole("alert").getByText(/conflicts with an active provider command/i))
    .toBeVisible();

  // Create `/review` with Chinese parameters and verify auto-extraction + config + reorder.
  await userEvent.fill(nameInput, "review");
  await userEvent.fill(
    templateInput,
    "请对 {{审查对象}} 进行审查，重点关注 {{检查方向}}，禁止自动执行 /clear",
  );
  await expect.element(page.getByText("{{审查对象}}")).toBeVisible();
  await expect.element(page.getByText("{{检查方向}}")).toBeVisible();

  // Mark 审查对象 required, set default for 检查方向, verify reorder up/down preserves config.
  await userEvent.click(page.getByRole("switch", { name: /Required parameter 审查对象/i }));
  await userEvent.fill(page.getByLabelText(/Default value for 检查方向/i), "性能");
  await userEvent.click(page.getByRole("button", { name: /Move 检查方向 up/i }));
  await expect.element(page.getByText("/review(检查方向=性能, 审查对象*)")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: /Move 检查方向 down/i }));
  await expect.element(page.getByText("/review(审查对象*, 检查方向=性能)")).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: /Create command/i }));

  // Close dialog and select `/review` from `/` menu.
  await userEvent.click(page.getByRole("button", { name: /^Close$/i }).first());
  const input = screen.getByLabelText("Composer prompt");
  await userEvent.clear(input);
  await userEvent.type(input, "/rev");
  await userEvent.click(screen.getByText("/review"));

  // Selecting inserts `/review()` with cursor inside parens and does NOT send.
  expect(onTurnSent).not.toHaveBeenCalled();
  await expect.element(input).toHaveValue("/review()");
  await expect.element(page.getByText("Required")).toBeVisible();

  // Sending without required `审查对象` fails with clear error and preserves draft.
  await userEvent.click(screen.getByRole("button", { name: /^Send$/i }));
  await expect.element(screen.getByRole("alert")).toBeVisible();
  expect(onTurnSent).not.toHaveBeenCalled();
  await expect.element(input).toHaveValue("/review()");

  // Fill positional arguments and send -> expands once and neutralizes embedded `/clear`.
  await userEvent.fill(input, "/review(文件引用功能, 性能与边界)");
  await userEvent.click(screen.getByRole("button", { name: /^Send$/i }));
  expect(onTurnSent).toHaveBeenCalledTimes(1);
  const sentText = onTurnSent.mock.calls[0]?.[0] as string;
  expect(sentText).toContain("请对 文件引用功能 进行审查，重点关注 性能与边界");
  expect(isSlashCommand({ text: sentText, attachments: [] })).toBe(false);
  expect(isClearComposerCommand(sentText)).toBe(false);

  // Keyword, quoted comma, and Chinese punctuation invocation expands once cleanly.
  await userEvent.fill(input, "/review（“文件引用，菜单”，检查方向＝安全）");
  await userEvent.click(screen.getByRole("button", { name: /^Send$/i }));
  expect(onTurnSent).toHaveBeenCalledTimes(2);
  expect(onTurnSent.mock.calls[1]?.[0]).toContain("请对 文件引用，菜单 进行审查，重点关注 安全");
});

it("localizes verified built-in and provider commands in zh while keeping English command names and unknown descriptions verbatim", async () => {
  resetCustomCommandsStore();
  await using screen = await render(<SlashComposerHarness initialPrompt="/" />, { locale: "zh" });

  // Original English command names stay intact while verified descriptions follow zh locale.
  await expect.element(screen.getByText("/compact")).toBeVisible();
  await expect.element(screen.getByText("总结对话并压缩上下文占用")).toBeVisible();
  await expect.element(screen.getByText("/goal")).toBeVisible();
  await expect.element(screen.getByText("设定持续推进的目标，直到任务完成")).toBeVisible();
  await expect.element(screen.getByText("/usage-limits")).toBeVisible();
  await expect.element(screen.getByText("查看当前提供商的用量额度")).toBeVisible();
  // Unknown command description stays verbatim English.
  await expect.element(screen.getByText("/deploy-staging")).toBeVisible();
  await expect.element(screen.getByText("Deploy current branch to staging cluster")).toBeVisible();

  // Searching by Chinese description text must NOT match `/compact`.
  const input = screen.getByLabelText("Composer prompt");
  await userEvent.clear(input);
  await userEvent.type(input, "/压缩");
  await expect.element(screen.getByText(/没有匹配的命令/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "新建命令" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "管理命令" })).toBeVisible();
});

it("isolates project commands across workspaces and requires confirmation before deleting", async () => {
  resetCustomCommandsStore();
  useComposerCustomCommandsStore.getState().upsertCustomCommand(
    { environmentId: ENV_ID, cwd: CWD_A },
    {
      name: "progress",
      description: "Repo A progress",
      template: "汇报 Repo A 进度",
      parameters: [],
      scope: "project",
    },
  );

  await using screen = await render(<SlashComposerHarness initialPrompt="/" cwd={CWD_A} />);
  await expect.element(screen.getByText("/progress")).toBeVisible();

  // Switching to Workspace B hides Workspace A's project command.
  await screen.rerender(<SlashComposerHarness initialPrompt="/" cwd={CWD_B} />);
  expect(document.body.textContent).not.toContain("/progress");

  // Switch back to Workspace A and verify delete confirmation.
  await screen.rerender(<SlashComposerHarness initialPrompt="/" cwd={CWD_A} />);
  await userEvent.click(screen.getByRole("button", { name: /Manage commands/i }));
  await userEvent.click(page.getByRole("button", { name: /Delete \/progress/i }));
  await expect.element(page.getByText(/Delete \/progress\?/i)).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: /^Cancel$/i }));
  await expect.element(page.getByRole("dialog").getByText("/progress")).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: /Delete \/progress/i }));
  await userEvent.click(page.getByRole("button", { name: /^Delete$/i }));
  await expect.element(page.getByText(/No custom commands yet/i)).toBeVisible();
});
