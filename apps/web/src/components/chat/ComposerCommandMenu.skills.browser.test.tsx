import { EMPTY_COMPOSER_SKILLS_STATE } from "@t3tools/client-runtime/state/composer-skills";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ScopedThreadRef } from "@t3tools/contracts/environment";
import { ProjectCreateSkillError, ProjectDeleteSkillError } from "@t3tools/contracts/project";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProviderSkill } from "@t3tools/contracts/server";
import * as Cause from "effect/Cause";
import { useEffect, useRef, useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { COMPOSER_SKILLS_STORAGE_KEY, useComposerSkillsStore } from "../../composerSkillsStore";
import {
  detectComposerTrigger,
  extendReplacementRangeForTrailingSpace,
  replaceTextRange,
} from "../../composer-logic";
import { leadingBoundary } from "@t3tools/client-runtime/composer-editor/inline-context-references";
import { ComposerCommandMenu, type ComposerCommandItem } from "./ComposerCommandMenu";
import { skillInstructionsOpener } from "./SkillInlineText";
import { SkillManagerDialog, type SkillManagerTab } from "./SkillManagerDialog";
import { useComposerMenuItems } from "./useComposerMenuItems";

const ENV_ID = EnvironmentId.make("test-skills-env");
const INSTANCE_ID = ProviderInstanceId.make("codex-default");
const CODEX = ProviderDriverKind.make("codex");
const CWD = "/isolated/workspace";

const mockState = vi.hoisted(() => ({
  canCreateSkill: true,
  canDeleteSkill: true,
  canReadWorkspaceFiles: true,
  canRefreshProviders: true,
  createSkillFailure: null as unknown,
  deleteSkillFailure: null as unknown,
  readFileResult: null as
    | { readonly ok: true; readonly contents: string; readonly truncated?: boolean }
    | { readonly ok: false; readonly error: unknown }
    | null,
  createdCalls: [] as Array<Record<string, unknown>>,
  deletedCalls: [] as Array<Record<string, unknown>>,
  refreshedCalls: [] as Array<Record<string, unknown>>,
  onAfterMutate: null as
    | ((kind: "create" | "delete", payload: Record<string, unknown>) => void)
    | null,
}));

vi.mock(import("../../state/session"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useEnvironmentScope: () => mockState.canReadWorkspaceFiles,
  };
});

vi.mock(import("../../state/projects"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  return {
    ...actual,
    projectEnvironment: {
      ...actual.projectEnvironment,
      createSkill: {
        ...actual.projectEnvironment.createSkill,
        permissionAtom: () => Atom.make(() => mockState.canCreateSkill),
      },
      deleteSkill: {
        ...actual.projectEnvironment.deleteSkill,
        permissionAtom: () => Atom.make(() => mockState.canDeleteSkill),
      },
    },
  };
});

vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      refreshProviders: {
        ...actual.serverEnvironment.refreshProviders,
        permissionAtom: () => Atom.make(() => mockState.canRefreshProviders),
      },
    },
  };
});

vi.mock(import("@t3tools/client-runtime/state/runtime"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    runAtomCommand: (async (
      _registry: unknown,
      command: { label?: string },
      args: { input: Record<string, unknown> },
    ) => {
      if (command.label === "environment-data:projects:create-skill") {
        mockState.createdCalls.push(args.input);
        if (mockState.createSkillFailure !== null) {
          return { _tag: "Failure", cause: Cause.fail(mockState.createSkillFailure) };
        }
        const root = String(args.input.root);
        const slug = String(args.input.slug);
        const relativePath = `${root}/${slug}/SKILL.md`;
        const value = {
          relativePath,
          path: `${CWD}/${relativePath}`,
          root,
          slug,
        };
        mockState.onAfterMutate?.("create", { ...args.input, ...value });
        return { _tag: "Success", value };
      }
      if (command.label === "environment-data:projects:delete-skill") {
        mockState.deletedCalls.push(args.input);
        if (mockState.deleteSkillFailure !== null) {
          return { _tag: "Failure", cause: Cause.fail(mockState.deleteSkillFailure) };
        }
        const root = String(args.input.root);
        const slug = String(args.input.slug);
        const relativePath = `${root}/${slug}/SKILL.md`;
        mockState.onAfterMutate?.("delete", { ...args.input, relativePath });
        return { _tag: "Success", value: { relativePath, deleted: true } };
      }
      if (command.label === "environment-data:server:refresh-providers") {
        mockState.refreshedCalls.push(args.input);
        return { _tag: "Success", value: { providers: [] } };
      }
      return { _tag: "Success", value: {} };
    }) as never,
    executeAtomQuery: (async () => {
      if (mockState.readFileResult && !mockState.readFileResult.ok) {
        return { _tag: "Failure", cause: Cause.fail(mockState.readFileResult.error) };
      }
      return {
        _tag: "Success",
        value: {
          relativePath: "external/SKILL.md",
          contents: mockState.readFileResult?.ok ? mockState.readFileResult.contents : "",
          byteLength: 100,
          truncated: mockState.readFileResult?.ok
            ? Boolean(mockState.readFileResult.truncated)
            : false,
          exists: true,
        },
      };
    }) as never,
  };
});

const SAMPLE_SKILLS: ReadonlyArray<ServerProviderSkill> = [
  {
    name: "computer-use:computer-use",
    displayName: "computer-use:computer-use",
    path: "C:\\Users\\me\\.codex\\plugins\\cache\\openai-bundled\\computer-use\\0.1.0\\skills\\computer-use\\SKILL.md",
    scope: "user",
    enabled: true,
  },
  {
    name: "office:excel-live-control",
    displayName: "Excel Live Control",
    path: "C:\\Users\\me\\.codex\\plugins\\cache\\openai-primary-runtime\\office\\1.0.0\\skills\\excel-live-control\\SKILL.md",
    scope: "user",
    enabled: true,
  },
  {
    name: "test-t3-app",
    description: "Test T3 Code web and desktop UI through its built-in Browser panel.",
    path: `${CWD}/.agents/skills/test-t3-app/SKILL.md`,
    scope: "repo",
    enabled: true,
  },
  {
    name: "acme-deploy",
    displayName: "Acme Deploy",
    description: "Deploy Acme service to staging",
    path: `${CWD}/.agents/skills/acme-deploy/SKILL.md`,
    scope: "project",
    enabled: true,
  },
  {
    name: "pdf",
    displayName: "Acme Billing PDF",
    description: "Export internal billing PDFs for Acme",
    path: `${CWD}/.agents/skills/pdf/SKILL.md`,
    scope: "project",
    enabled: true,
  },
  {
    name: "mcp-docs",
    displayName: "Documents",
    description: "Search Acme internal wiki via MCP",
    path: "mcp://acme-server/documents",
    enabled: true,
  },
  {
    name: "agent-only-internal",
    description: "Hidden from user invocation",
    path: `${CWD}/.agents/skills/agent-only-internal/SKILL.md`,
    scope: "project",
    enabled: true,
    userInvocable: false,
  },
  {
    name: "disabled-legacy",
    description: "Disabled skill",
    path: "/home/user/.codex/skills/disabled-legacy/SKILL.md",
    scope: "user",
    enabled: false,
  },
];

function setupTestState(options?: {
  readonly canCreateSkill?: boolean;
  readonly canDeleteSkill?: boolean;
  readonly canReadWorkspaceFiles?: boolean;
}) {
  window.localStorage.removeItem(COMPOSER_SKILLS_STORAGE_KEY);
  useComposerSkillsStore.setState({ ...EMPTY_COMPOSER_SKILLS_STATE });
  mockState.canCreateSkill = options?.canCreateSkill ?? true;
  mockState.canDeleteSkill = options?.canDeleteSkill ?? true;
  mockState.canReadWorkspaceFiles = options?.canReadWorkspaceFiles ?? true;
  mockState.canRefreshProviders = true;
  mockState.createSkillFailure = null;
  mockState.deleteSkillFailure = null;
  mockState.readFileResult = null;
  mockState.createdCalls = [];
  mockState.deletedCalls = [];
  mockState.refreshedCalls = [];
  mockState.onAfterMutate = null;
}

function SkillComposerHarness(props: {
  readonly initialSkills?: ReadonlyArray<ServerProviderSkill>;
  readonly initialPrompt?: string;
  readonly providerDriver?: ProviderDriverKind;
  readonly providerDisplayName?: string;
  readonly initialManagerOpen?: boolean;
  readonly onViewInstructions?: (skillPath: string) => void;
}) {
  const [skills, setSkills] = useState<ReadonlyArray<ServerProviderSkill>>(
    props.initialSkills ?? SAMPLE_SKILLS,
  );
  const [prompt, setPrompt] = useState(props.initialPrompt ?? "$");
  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  const [manager, setManager] = useState<{ open: boolean; tab: SkillManagerTab }>({
    open: props.initialManagerOpen ?? false,
    tab: "list",
  });

  useEffect(() => {
    mockState.onAfterMutate = (kind, payload) => {
      if (kind === "create") {
        const nextSkill: ServerProviderSkill = {
          name: String(payload.slug),
          description: String(payload.description),
          path: String(payload.path),
          scope: "project",
          enabled: true,
        };
        setSkills((current) => [...current, nextSkill]);
      } else if (kind === "delete") {
        const slug = String(payload.slug);
        setSkills((current) => current.filter((skill) => skill.name !== slug));
      }
    };
    return () => {
      mockState.onAfterMutate = null;
    };
  }, []);

  const trigger = detectComposerTrigger(prompt, prompt.length);
  const providerDriver = props.providerDriver ?? CODEX;
  const providerDisplayName = props.providerDisplayName ?? "Codex";

  const { items, isLoading, emptyState, hiddenSkillCount } = useComposerMenuItems({
    composerTrigger: trigger,
    environmentId: ENV_ID,
    linkedEnvironments: new Map(),
    gitCwd: CWD,
    activeThreadId: null,
    pullRequestProjectId: null,
    pullRequestRepository: null,
    threadPullRequests: undefined,
    sideChatAvailable: false,
    sideChatDisabledReason: null,
    forkAvailable: false,
    secretAvailable: false,
    freshSessionAvailable: false,
    compactSlashCommandAvailable: false,
    selectedProvider: providerDriver,
    selectedProviderDisplayName: providerDisplayName,
    selectedProviderSkills: skills,
    selectedProviderSlashCommands: [],
    slashCommandAtPromptStart: true,
    showSkillsInSlashMenu: true,
    workspaceSkillsScanning: false,
    questionAttachmentTarget: null,
    modelMentions: { instanceEntries: [], modelOptionsByInstance: new Map() },
  });

  const resolvedActiveId = items.some((item) => item.id === activeItemId)
    ? activeItemId
    : (items[0]?.id ?? null);

  const handleSelect = (item: ComposerCommandItem) => {
    if (item.type !== "skill" || !trigger) return;
    const replaced = replaceTextRange(
      prompt,
      trigger.rangeStart,
      trigger.rangeEnd,
      `$${item.skill.name} `,
    );
    setPrompt(replaced.text);
  };

  /** Mirrors ChatComposer.onInsertManagedSkill using expanded cursor + leadingBoundary. */
  const handleInsertManagedSkill = (skill: ServerProviderSkill) => {
    const replacement = `$${skill.name} `;
    if (trigger?.kind === "skill") {
      const rangeEnd = extendReplacementRangeForTrailingSpace(
        prompt,
        trigger.rangeEnd,
        replacement,
      );
      setPrompt(replaceTextRange(prompt, trigger.rangeStart, rangeEnd, replacement).text);
      return;
    }
    const expandedCursor = prompt.length;
    const boundary = leadingBoundary(prompt, expandedCursor);
    const rangeEnd = extendReplacementRangeForTrailingSpace(prompt, expandedCursor, replacement);
    setPrompt(replaceTextRange(prompt, expandedCursor, rangeEnd, `${boundary}${replacement}`).text);
  };

  const composerFormRef = useRef<HTMLFormElement | null>(null);

  return (
    <div className="mx-auto max-w-2xl space-y-3 p-4">
      {trigger ? (
        <ComposerCommandMenu
          listId="skills-test-list"
          composerFormRef={composerFormRef}
          items={items}
          resolvedTheme="light"
          isLoading={isLoading}
          triggerKind={trigger.kind}
          emptyStateText={emptyState}
          activeItemId={resolvedActiveId}
          hiddenSkillCount={hiddenSkillCount}
          onHighlightedItemChange={setActiveItemId}
          onSelect={handleSelect}
          onManageSkills={(initialTab = "list") => setManager({ open: true, tab: initialTab })}
          onDismiss={() => {}}
        />
      ) : null}

      <textarea
        aria-label="Composer prompt"
        className="w-full rounded-lg border border-border bg-background p-2 text-sm"
        value={prompt}
        onChange={(event) => setPrompt(event.target.value)}
      />

      <SkillManagerDialog
        open={manager.open}
        initialTab={manager.tab}
        environmentId={ENV_ID}
        providerDriver={providerDriver}
        providerInstanceId={INSTANCE_ID}
        providerDisplayName={providerDisplayName}
        cwd={CWD}
        skills={skills}
        onOpenChange={(open) => setManager((current) => ({ ...current, open }))}
        onInsertSkill={handleInsertManagedSkill}
        onViewInstructions={props.onViewInstructions}
      />
    </div>
  );
}

it("renders verified Chinese skills without falsely localizing user pdf/MCP skills, parses Windows cache plugin paths, and preserves raw $id", async () => {
  setupTestState();
  const openedPaths: string[] = [];
  await using screen = await render(
    <SkillComposerHarness onViewInstructions={(skillPath) => openedPaths.push(skillPath)} />,
    { locale: "zh" },
  );

  await expect.element(screen.getByText("电脑操控")).toBeVisible();
  await expect.element(screen.getByText("Excel 实时控制")).toBeVisible();
  await expect.element(screen.getByText("测试 Web 与桌面端")).toBeVisible();
  // Self-created `pdf` and MCP `Documents` MUST preserve their original titles & descriptions
  await expect.element(screen.getByText("Acme Billing PDF")).toBeVisible();
  await expect.element(screen.getByText("Export internal billing PDFs for Acme")).toBeVisible();
  await expect.element(screen.getByText("Search Acme internal wiki via MCP")).toBeVisible();
  // Non-invocable skills must never appear in the $ menu.
  expect(screen.container.textContent).not.toContain("agent-only-internal");
  expect(screen.container.textContent).not.toContain("disabled-legacy");

  // Open SkillManagerDialog to confirm real plugin/bundle metadata (NOT "cache") and virtual path has no View button
  await userEvent.click(screen.getByRole("button", { name: "管理技能" }));
  const dialog = page.getByRole("dialog");
  await expect.element(dialog.getByText("插件：computer-use (openai-bundled)")).toBeVisible();
  await expect
    .element(dialog.getByText("由当前提供方运行时直接托管（无本地文件路径）。"))
    .toBeVisible();

  // Verify skillInstructionsOpener refuses acp://, pi:skill:, mcp:// virtual paths
  const ref = ScopedThreadRef.make({
    environmentId: ENV_ID,
    threadId: ThreadId.make("thread-1"),
  });
  expect(skillInstructionsOpener(ref, { path: "acp://skill/foo" })).toBeUndefined();
  expect(skillInstructionsOpener(ref, { path: "pi:skill:foo" })).toBeUndefined();
  expect(skillInstructionsOpener(ref, { path: "mcp://acme/docs" })).toBeUndefined();
  expect(skillInstructionsOpener(ref, { path: `${CWD}/.agents/skills/pdf/SKILL.md` })).toBeTypeOf(
    "function",
  );

  await userEvent.click(dialog.getByRole("button", { name: "完成" }));

  const input = screen.getByRole("textbox", { name: "Composer prompt" });
  await userEvent.clear(input);
  await userEvent.type(input, "$电脑操控");
  await expect.element(screen.getByText("电脑操控")).toBeVisible();

  await userEvent.clear(input);
  await userEvent.type(input, "$computer-use");
  await expect.element(screen.getByText("电脑操控")).toBeVisible();

  await userEvent.click(screen.getByText("电脑操控"));
  await expect.element(input).toHaveValue("$computer-use:computer-use ");
  expect(openedPaths).toEqual([]);
});

it("preserves @ file mention links and leaves no stray $ when inserting a skill from SkillManagerDialog", async () => {
  setupTestState();
  {
    const initialPromptWithAtAndDollar = "[@README.md](file:///isolated/workspace/README.md) $";
    await using screen = await render(
      <SkillComposerHarness initialPrompt={initialPromptWithAtAndDollar} />,
      { locale: "zh" },
    );

    await userEvent.click(screen.getByRole("button", { name: "管理技能" }));
    const dialog = page.getByRole("dialog");
    await userEvent.fill(dialog.getByRole("searchbox", { name: "搜索技能" }), "acme-deploy");
    await userEvent.click(dialog.getByRole("button", { name: "使用" }));

    const input = screen.getByRole("textbox", { name: "Composer prompt" });
    await expect
      .element(input)
      .toHaveValue("[@README.md](file:///isolated/workspace/README.md) $acme-deploy ");
  }

  // Also test inserting right after an @ link with NO trailing `$` (expanded cursor fallback path)
  {
    await using screen2 = await render(
      <SkillComposerHarness
        initialPrompt="[@README.md](file:///isolated/workspace/README.md)"
        initialManagerOpen
      />,
      { locale: "zh" },
    );
    const dialog2 = page.getByRole("dialog");
    await userEvent.fill(dialog2.getByRole("searchbox", { name: "搜索技能" }), "acme-deploy");
    await userEvent.click(dialog2.getByRole("button", { name: "使用" }));
    const input2 = screen2.getByRole("textbox", { name: "Composer prompt" });
    await expect
      .element(input2)
      .toHaveValue("[@README.md](file:///isolated/workspace/README.md) $acme-deploy ");
  }
});

it("allows customizing third-party labels per locale, hiding all skills, and recovering from empty $ state", async () => {
  setupTestState();
  await using screen = await render(<SkillComposerHarness initialSkills={[SAMPLE_SKILLS[3]!]} />, {
    locale: "zh",
  });

  await expect.element(screen.getByText("Acme Deploy")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "管理技能" }));

  const dialog = page.getByRole("dialog");
  await userEvent.click(dialog.getByRole("button", { name: "来源说明" }));
  await expect.element(dialog.getByText("这些技能来源分别是什么意思？")).toBeVisible();

  await userEvent.click(dialog.getByRole("button", { name: "自定义显示" }));
  const labelInput = dialog.getByLabelText("显示名称");
  await userEvent.clear(labelInput);
  await userEvent.type(labelInput, "Acme 预发部署");
  await userEvent.click(dialog.getByRole("button", { name: "保存显示设置" }));
  await expect.element(dialog.getByText("Acme 预发部署")).toBeVisible();

  await userEvent.click(dialog.getByRole("button", { name: "隐藏" }));
  await userEvent.click(dialog.getByRole("button", { name: "完成" }));

  await expect
    .element(screen.getByText("所有技能都已隐藏。点击“管理技能”可恢复显示或新建技能。"))
    .toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "管理技能" }));
  await userEvent.click(dialog.getByRole("button", { name: /恢复已隐藏/ }));
  await userEvent.click(dialog.getByRole("button", { name: "完成" }));

  await expect.element(screen.getByText("Acme 预发部署")).toBeVisible();
});

it("creates, imports, refreshes, and safely deletes user-created skills with confirmation while handling real Effect Cause failures", async () => {
  setupTestState();
  await using screen = await render(<SkillComposerHarness />, { locale: "zh" });

  await userEvent.click(screen.getByRole("button", { name: "新建技能" }));
  const dialog = page.getByRole("dialog");
  await expect.element(dialog.getByText(".agents/skills/<skill-id>/SKILL.md")).toBeVisible();

  await userEvent.type(dialog.getByLabelText("技能 ID（$name）"), "release-notes");
  await userEvent.type(dialog.getByLabelText("显示名称（可选，仅当前语言）"), "发布说明生成");
  await userEvent.type(dialog.getByLabelText("用途简介"), "根据已合并 PR 生成发布说明");
  await userEvent.type(
    dialog.getByLabelText("技能指令（Markdown）"),
    "# 发布说明\n\n按类别整理改动。",
  );
  await userEvent.click(dialog.getByRole("button", { name: "创建并刷新技能" }));

  await expect.element(dialog.getByText("发布说明生成")).toBeVisible();
  await expect.element(screen.getByText("发布说明生成")).toBeVisible();
  expect(mockState.createdCalls).toHaveLength(1);
  expect(mockState.refreshedCalls).toHaveLength(1);

  // Only our newly created skill exposes Delete
  const deleteButtons = dialog.getByRole("button", { name: "删除" });
  await expect.poll(() => deleteButtons.elements().length).toBe(1);

  // Server rejects delete with real Cause.fail(ProjectDeleteSkillError reason="modified") -> shows localized notice & prunes Delete button
  mockState.deleteSkillFailure = new ProjectDeleteSkillError({
    reason: "modified",
    message: "SKILL.md was modified externally",
  });
  await userEvent.fill(dialog.getByRole("searchbox", { name: "搜索技能" }), "release-notes");
  await userEvent.click(dialog.getByRole("button", { name: "删除" }));
  const confirmDialog = page.getByRole("alertdialog");
  await expect.element(confirmDialog.getByText("确认从工作区删除该技能？")).toBeVisible();
  await userEvent.click(confirmDialog.getByRole("button", { name: "永久删除" }));
  await expect
    .element(dialog.getByText("无法删除该技能，因为 SKILL.md 在创建后已被外部修改。请改用“隐藏”。"))
    .toBeVisible();
  await expect.poll(() => dialog.getByRole("button", { name: "删除" }).elements().length).toBe(0);
});

it("gates path import on filesystem:read, rejects truncated/restricted frontmatter, and clears stale fields on reload", async () => {
  setupTestState({ canReadWorkspaceFiles: false });
  await using screen = await render(<SkillComposerHarness />, { locale: "zh" });

  await userEvent.click(screen.getByRole("button", { name: "管理技能" }));
  const dialog = page.getByRole("dialog");
  await userEvent.click(dialog.getByRole("button", { name: "导入技能" }));

  // Path import input & Load button must be disabled without filesystem:read
  await expect.element(dialog.getByLabelText("已有技能文件路径")).toBeDisabled();
  await expect
    .element(
      dialog.getByText(
        "从当前环境路径加载文件需要文件读取权限。你仍可在下方选择本地文件或粘贴 Markdown。",
      ),
    )
    .toBeVisible();

  // Paste valid skill with extra metadata -> shows metadata notice and enables import
  const mdInput = dialog.getByLabelText("粘贴 SKILL.md 内容");
  await userEvent.fill(
    mdInput,
    "---\nname: first-skill\ndescription: First purpose\nauthor: Alice\n---\n\nFirst body.",
  );
  await expect.element(dialog.getByLabelText("技能 ID（$name）")).toHaveValue("first-skill");
  await expect.element(dialog.getByText(/其他附加 frontmatter 元数据/)).toBeVisible();

  // Paste restricted frontmatter -> blocks import AND replaces stale slug/description
  await userEvent.fill(
    mdInput,
    "---\nname: guarded-skill\ndescription: Restricted\nuser-invocable: false\nallowed-tools: Read\n---\n\nGuarded body.",
  );
  await expect.element(dialog.getByLabelText("技能 ID（$name）")).toHaveValue("guarded-skill");
  await expect.element(dialog.getByText("无法安全导入包含受限字段的 frontmatter")).toBeVisible();
  await expect.element(dialog.getByText("user-invocable, allowed-tools")).toBeVisible();
  await expect.element(dialog.getByRole("button", { name: "导入到项目工作区" })).toBeDisabled();

  // Paste minimal plain markdown with NO name/description -> stale slug & description MUST be cleared
  await userEvent.fill(mdInput, "Plain body without heading");
  await expect.element(dialog.getByLabelText("技能 ID（$name）")).toHaveValue("");
  await expect.element(dialog.getByLabelText("用途简介")).toHaveValue("");

  // Re-test with filesystem:read enabled and truncated file returned from server
  setupTestState({ canReadWorkspaceFiles: true });
  mockState.readFileResult = { ok: true, contents: "truncated...", truncated: true };
  await using _screen2 = await render(<SkillComposerHarness initialManagerOpen />, {
    locale: "zh",
  });
  const dialog2 = page.getByRole("dialog");
  await userEvent.click(dialog2.getByRole("button", { name: "导入技能" }));
  await userEvent.fill(dialog2.getByLabelText("已有技能文件路径"), "external/huge/SKILL.md");
  await userEvent.click(dialog2.getByRole("button", { name: "加载" }));
  await expect
    .element(
      dialog2.getByText("该技能文件过大已被截断，无法安全导入。请手动将其复制到项目技能目录中。"),
    )
    .toBeVisible();
});

it("unwraps real Effect Cause failures for conflict and older remote servers without closing create form", async () => {
  setupTestState();
  mockState.createSkillFailure = new ProjectCreateSkillError({
    reason: "conflict",
    message: "A skill already exists at '.agents/skills/test-t3-app/SKILL.md'.",
  });
  await using screen = await render(<SkillComposerHarness />, { locale: "zh" });

  await userEvent.click(screen.getByRole("button", { name: "新建技能" }));
  const dialog = page.getByRole("dialog");
  await userEvent.type(dialog.getByLabelText("技能 ID（$name）"), "test-t3-app");
  await userEvent.type(dialog.getByLabelText("用途简介"), "Duplicate skill test");
  await userEvent.type(dialog.getByLabelText("技能指令（Markdown）"), "Do not overwrite.");
  await userEvent.click(dialog.getByRole("button", { name: "创建并刷新技能" }));

  await expect
    .element(dialog.getByText("该目录中已存在同名 ID 的技能。请更换其他 ID，不会覆盖已有文件。"))
    .toBeVisible();

  // Simulate older remote server returning RpcClientError
  mockState.createSkillFailure = { _tag: "RpcClientError", message: "Unknown RPC method" };
  await userEvent.click(dialog.getByRole("button", { name: "创建并刷新技能" }));
  await expect
    .element(
      dialog.getByText(
        "当前环境的服务端尚不支持创建项目技能。请升级服务端，或直接在该主机上添加 SKILL.md。",
      ),
    )
    .toBeVisible();
});

it("enforces write permission denial on create form", async () => {
  setupTestState({ canCreateSkill: false, canDeleteSkill: false });
  await using screen = await render(<SkillComposerHarness />, { locale: "zh" });

  await userEvent.click(screen.getByRole("button", { name: "新建技能" }));
  const dialog = page.getByRole("dialog");
  await expect.element(dialog.getByText("当前无法在此创建项目技能")).toBeVisible();
  await expect.element(dialog.getByRole("button", { name: "创建并刷新技能" })).toBeDisabled();
});
