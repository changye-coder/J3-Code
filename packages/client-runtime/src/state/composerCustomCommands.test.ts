import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { COMPOSER_CONTEXT_CUSTOM_COMMAND_PARAM_NAME_MAX_CHARS, COMPOSER_CONTEXT_CUSTOM_COMMAND_PARAMS_MAX, COMPOSER_CONTEXT_CUSTOM_COMMAND_RAW_MAX_CHARS, COMPOSER_CONTEXT_CUSTOM_COMMANDS_MAX, OrchestrationMessageContext } from "@t3tools/contracts/composerContext";
import {
  collectComposerContextReferences,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";
import {
  isClearComposerCommand,
  isSlashCommand,
  parseSideChatCommand,
} from "@t3tools/shared/composerTrigger";
import * as Schema from "effect/Schema";
import { type M } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import {
  buildCustomCommandDisplayMarkdown,
  deleteCustomCommandInState,
  detectActiveCustomCommandCall,
  EMPTY_COMPOSER_CUSTOM_COMMANDS_STATE,
  expandCustomCommandsInPrompt,
  extractCustomCommandParameterNames,
  formatCustomCommandInsertion,
  parseCustomCommandHref,
  reorderCustomCommandParameters,
  resolveCustomCommandInvocations,
  sanitizeComposerCustomCommandsState,
  selectEffectiveCustomCommands,
  shiftCustomCommandInvocationsForPrefixedText,
  syncCustomCommandParameters,
  trimExpandedCustomCommands,
  upsertCustomCommandInState,
  validateCustomCommandDraft,
  type CustomCommand,
  type CustomCommandWorkspaceScope,
} from "./composerCustomCommands.ts";

const ENV_A = EnvironmentId.make("env-a");
const decodeMessageContext = Schema.decodeUnknownSync(OrchestrationMessageContext);
const ENV_B = EnvironmentId.make("env-b");
const WS_A: CustomCommandWorkspaceScope = { environmentId: ENV_A, cwd: "E:\\AI\\RepoA\\" };
const WS_A_SAME: CustomCommandWorkspaceScope = { environmentId: ENV_A, cwd: "e:/ai/repoa" };
const WS_B: CustomCommandWorkspaceScope = { environmentId: ENV_A, cwd: "E:\\AI\\RepoB" };
const WS_OTHER_ENV: CustomCommandWorkspaceScope = { environmentId: ENV_B, cwd: "E:\\AI\\RepoA" };

function makeReviewCommand(overrides?: Partial<CustomCommand>): CustomCommand {
  return {
    id: "cmd-review",
    name: "review",
    description: "Code review template",
    template: "请对 {{审查对象}} 进行审查，重点关注 {{检查方向}}",
    parameters: [
      {
        name: "审查对象",
        description: "要审查的模块或文件",
        defaultValue: "当前改动",
        required: true,
      },
      { name: "检查方向", description: "重点维度", defaultValue: "正确性与边界", required: false },
    ],
    scope: "personal",
    createdAtMs: 1,
    updatedAtMs: 1,
    ...overrides,
  };
}

describe("parameter extraction, sync, and reordering", () => {
  it("extracts Chinese, English, digit, and underscore placeholders in first-appearance order without duplicates", () => {
    const template =
      "检查 {{审查对象}} 的 {{focus_area}}，结合 {{item_1}}，再复核 {{ 审查对象 }} 与 {{focus_area}}";
    expect(extractCustomCommandParameterNames(template)).toEqual([
      "审查对象",
      "focus_area",
      "item_1",
    ]);
  });

  it("preserves existing config and dragged order when editing template", () => {
    const initial = [
      { name: "检查方向", description: "维度", defaultValue: "性能", required: false },
      { name: "审查对象", description: "目标", defaultValue: "", required: true },
    ];
    const next = syncCustomCommandParameters(
      "请对 {{审查对象}} 审查 {{检查方向}}，输出 {{格式}}",
      initial,
    );
    expect(next).toEqual([
      { name: "检查方向", description: "维度", defaultValue: "性能", required: false },
      { name: "审查对象", description: "目标", defaultValue: "", required: true },
      { name: "格式", description: "", defaultValue: "", required: false },
    ]);

    const reordered = reorderCustomCommandParameters(next, 2, 0);
    expect(reordered.map((param) => param.name)).toEqual(["格式", "检查方向", "审查对象"]);
  });

  it("formats insertion text with cursor inside parens for parameterized commands", () => {
    const progress = makeReviewCommand({
      name: "progress",
      template: "汇报当前进展",
      parameters: [],
    });
    expect(formatCustomCommandInsertion(progress)).toEqual({
      replacement: "/progress ",
      cursorOffset: 10,
    });

    const review = makeReviewCommand();
    expect(formatCustomCommandInsertion(review)).toEqual({
      replacement: "/review()",
      cursorOffset: 8,
    });
  });
});

describe("workspace isolation, precedence, and conflict validation", () => {
  it("retains saved templates when other projects and commands are added", () => {
    let state = EMPTY_COMPOSER_CUSTOM_COMMANDS_STATE;
    const template = "a".repeat(32_000) + " {{target}}";
    for (let i = 0; i < 129; i++) {
      const scope = { ...WS_A, cwd: "/repo/" + i };
      const input = { ...makeReviewCommand(), id: String(i), nowMs: i, name: "review" + i };
      state = upsertCustomCommandInState(state, null, input);
      state = upsertCustomCommandInState(state, scope, {
        ...input,
        id: "project-" + i,
        scope: "project",
        template: i === 0 ? template : "status",
      });
    }
    const restored = sanitizeComposerCustomCommandsState(JSON.parse(JSON.stringify(state)));
    expect(restored.personal).toHaveLength(129);
    expect(Object.keys(restored.byWorkspace)).toHaveLength(129);
    expect(Object.values(restored.byWorkspace)[0]?.[0]?.template).toBe(template);
  });

  it("isolates project commands by environment and normalized workspace cwd and lets project override personal", () => {
    let state = EMPTY_COMPOSER_CUSTOM_COMMANDS_STATE;
    state = upsertCustomCommandInState(state, WS_A, {
      id: "p-1",
      name: "review",
      description: "Personal review",
      template: "Personal {{target}}",
      parameters: [{ name: "target", description: "", defaultValue: "all", required: false }],
      scope: "personal",
      nowMs: 10,
    });
    state = upsertCustomCommandInState(state, WS_A, {
      id: "w-1",
      name: "review",
      description: "RepoA review",
      template: "RepoA {{target}}",
      parameters: [{ name: "target", description: "", defaultValue: "repoA", required: false }],
      scope: "project",
      nowMs: 20,
    });

    // RepoA (with different Windows casing/slashes) resolves project override.
    const inRepoA = selectEffectiveCustomCommands(state, WS_A_SAME).filter(
      (c) => !c.id.startsWith("builtin:"),
    );
    expect(inRepoA).toHaveLength(1);
    expect(inRepoA[0]?.id).toBe("w-1");
    expect(inRepoA[0]?.scope).toBe("project");

    // RepoB and another environment with same path see personal command only.
    const inRepoB = selectEffectiveCustomCommands(state, WS_B).filter(
      (c) => !c.id.startsWith("builtin:"),
    );
    expect(inRepoB).toHaveLength(1);
    expect(inRepoB[0]?.id).toBe("p-1");

    const inOtherEnv = selectEffectiveCustomCommands(state, WS_OTHER_ENV).filter(
      (c) => !c.id.startsWith("builtin:"),
    );
    expect(inOtherEnv).toHaveLength(1);
    expect(inOtherEnv[0]?.id).toBe("p-1");

    // Delete project override -> personal becomes active again in RepoA.
    state = deleteCustomCommandInState(state, WS_A_SAME, "w-1", "project");
    expect(
      selectEffectiveCustomCommands(state, WS_A)
        .filter((c) => !c.id.startsWith("builtin:"))
        .map((c) => c.id),
    ).toEqual(["p-1"]);
  });

  it("exposes built-in /sync-model-profiles command and expands it cleanly", () => {
    const commands = selectEffectiveCustomCommands(EMPTY_COMPOSER_CUSTOM_COMMANDS_STATE, WS_A);
    const syncCommand = commands.find((c) => c.name === "sync-model-profiles");
    expect(syncCommand).toBeDefined();
    expect(syncCommand?.id).toBe("builtin:sync-model-profiles");

    const expanded = expandCustomCommandsInPrompt({
      prompt: "/sync-model-profiles",
      commands,
    });
    expect(expanded.ok).toBe(true);
    if (!expanded.ok) return;
    expect(expanded.text).toContain("orchestrator_capabilities");
    expect(expanded.text).toContain("t3_model_profile_stats");
    expect(expanded.text).toContain("t3_model_profiles_update");
    expect(expanded.text).toContain("avoidFor");
    expect(expanded.text).toContain("Wait for explicit user confirmation");

    const fakeResolve = ((message: unknown) => `TRANSLATED:${String(message)}`) as M;
    const localized = selectEffectiveCustomCommands(
      EMPTY_COMPOSER_CUSTOM_COMMANDS_STATE,
      WS_A,
      undefined,
      fakeResolve,
    ).find((c) => c.id === "builtin:sync-model-profiles");
    expect(localized?.description).toMatch(/^TRANSLATED:/);
  });

  it("blocks conflicts with built-in commands, aliases, active provider commands, and same-scope duplicates", () => {
    const providerCommands = new Set(["compact", "goal"]);
    const builtinConflict = validateCustomCommandDraft({
      rawName: "btw",
      template: "hello",
      scope: "personal",
      state: EMPTY_COMPOSER_CUSTOM_COMMANDS_STATE,
      workspaceScope: WS_A,
      providerCommandNames: providerCommands,
    });
    expect(builtinConflict.ok).toBe(false);
    expect(builtinConflict.nameError).toMatch(/built-in/i);

    const providerConflict = validateCustomCommandDraft({
      rawName: "/compact",
      template: "hello",
      scope: "personal",
      state: EMPTY_COMPOSER_CUSTOM_COMMANDS_STATE,
      workspaceScope: WS_A,
      providerCommandNames: providerCommands,
    });
    expect(providerConflict.ok).toBe(false);
    expect(providerConflict.nameError).toMatch(/provider/i);

    const chineseName = validateCustomCommandDraft({
      rawName: "代码审查",
      template: "hello",
      scope: "personal",
      state: EMPTY_COMPOSER_CUSTOM_COMMANDS_STATE,
      workspaceScope: WS_A,
      providerCommandNames: providerCommands,
    });
    expect(chineseName.ok).toBe(false);

    const sanitized = sanitizeComposerCustomCommandsState({
      personal: [
        { id: "bad", name: "model", template: "hijack", scope: "personal" },
        { id: "good", name: "progress", template: "Summarize progress", scope: "personal" },
      ],
    });
    expect(sanitized.personal.map((c) => c.name)).toEqual(["progress"]);
  });
});

describe("expandCustomCommandsInPrompt", () => {
  it("expands positional, defaults, empty-slot skipping, keyword, mixed, quotes, Chinese IME, nested parens, and newlines", () => {
    const review = makeReviewCommand();
    const progress = makeReviewCommand({
      id: "cmd-progress",
      name: "progress",
      template: "请汇报当前任务进展",
      parameters: [],
    });
    const commands = [review, progress];

    // Prompt example: positional
    expect(
      expandCustomCommandsInPrompt({
        prompt: "/review(文件引用功能, 性能)",
        commands,
      }),
    ).toMatchObject({
      ok: true,
      text: "请对 文件引用功能 进行审查，重点关注 性能",
      expandedCount: 1,
    });

    // No-args / empty-parens use defaults
    expect(expandCustomCommandsInPrompt({ prompt: "/review", commands })).toMatchObject({
      ok: true,
      text: "请对 当前改动 进行审查，重点关注 正确性与边界",
      expandedCount: 1,
    });
    expect(expandCustomCommandsInPrompt({ prompt: "/review()", commands })).toMatchObject({
      ok: true,
      text: "请对 当前改动 进行审查，重点关注 正确性与边界",
      expandedCount: 1,
    });

    // Empty-slot skipping
    expect(expandCustomCommandsInPrompt({ prompt: "/review(, 性能)", commands })).toMatchObject({
      ok: true,
      text: "请对 当前改动 进行审查，重点关注 性能",
      expandedCount: 1,
    });

    // Keyword argument
    expect(
      expandCustomCommandsInPrompt({ prompt: "/review(检查方向=性能)", commands }),
    ).toMatchObject({
      ok: true,
      text: "请对 当前改动 进行审查，重点关注 性能",
      expandedCount: 1,
    });

    // Mixed positional + keyword
    expect(
      expandCustomCommandsInPrompt({ prompt: "/review(文件引用功能, 检查方向=安全)", commands }),
    ).toMatchObject({
      ok: true,
      text: "请对 文件引用功能 进行审查，重点关注 安全",
      expandedCount: 1,
    });

    // Quoted value containing commas
    expect(
      expandCustomCommandsInPrompt({
        prompt: '/review("文件引用, 命令菜单", "性能, 内存与边界")',
        commands,
      }),
    ).toMatchObject({
      ok: true,
      text: "请对 文件引用, 命令菜单 进行审查，重点关注 性能, 内存与边界",
      expandedCount: 1,
    });

    // Chinese IME fullwidth parens, comma, equals, and curly quotes
    expect(
      expandCustomCommandsInPrompt({
        prompt: "/review（“文件引用，菜单”，检查方向＝性能（重点首屏））",
        commands,
      }),
    ).toMatchObject({
      ok: true,
      text: "请对 文件引用，菜单 进行审查，重点关注 性能（重点首屏）",
      expandedCount: 1,
    });

    // Nested parens including serialized @file link + $skill + multiline
    expect(
      expandCustomCommandsInPrompt({
        prompt:
          "结合 $test-t3-app\n/review(\n  [ChatComposer.tsx](apps/web/src/components/chat/ChatComposer.tsx),\n  fn(a, b)\n)",
        commands,
      }),
    ).toMatchObject({
      ok: true,
      text: "结合 $test-t3-app\n请对 [ChatComposer.tsx](apps/web/src/components/chat/ChatComposer.tsx) 进行审查，重点关注 fn(a, b)",
      expandedCount: 1,
    });

    // No-parameter command
    expect(expandCustomCommandsInPrompt({ prompt: "/progress", commands })).toMatchObject({
      ok: true,
      text: "请汇报当前任务进展",
      expandedCount: 1,
    });
  });

  it("does not expand inside code spans, code fences, paths, or markdown links, and never recursively expands or executes embedded slash commands", () => {
    const outer = makeReviewCommand({
      id: "cmd-outer",
      name: "outer",
      template: "/clear and /inner and /compact {{target}}",
      parameters: [{ name: "target", description: "", defaultValue: "{{other}}", required: false }],
    });
    const inner = makeReviewCommand({
      id: "cmd-inner",
      name: "inner",
      template: "SHOULD NOT RUN",
      parameters: [],
    });

    const expanded = expandCustomCommandsInPrompt({
      prompt: "/outer({{审查对象}})",
      commands: [outer, inner],
    });
    expect(expanded.ok).toBe(true);
    if (expanded.ok) {
      expect(expanded.text).not.toContain("SHOULD NOT RUN");
      expect(expanded.text).toContain("{{审查对象}}");
      // Neutralized slash commands must not look like executable slash commands.
      expect(isSlashCommand({ text: expanded.text, attachments: [] })).toBe(false);
      expect(isClearComposerCommand(expanded.text)).toBe(false);
      expect(parseSideChatCommand(expanded.text)).toBeNull();
    }

    // Protected regions stay literal
    const protectedPrompt =
      "Check `/outer` and [outer.ts](/outer) and /outer/file.ts\n```\n/outer\n```";
    expect(
      expandCustomCommandsInPrompt({ prompt: protectedPrompt, commands: [outer, inner] }),
    ).toEqual({
      ok: true,
      text: protectedPrompt,
      expandedCount: 0,
      invocations: [],
    });
  });

  it("handles unquoted apostrophes and preserves file paths while neutralizing embedded slash commands", () => {
    const review = makeReviewCommand({
      template:
        "Inspect {{审查对象}} for {{检查方向}}; check /etc/hosts, /README.md, `code`/foo, [a](b)/foo, and do not run /clear or ，/compact.",
    });

    const expanded = expandCustomCommandsInPrompt({
      prompt: "/review(don't break auth, 检查方向=user's profile)",
      commands: [review],
    });
    expect(expanded.ok).toBe(true);
    if (expanded.ok) {
      expect(expanded.text).toContain("Inspect don't break auth for user's profile");
      expect(expanded.text).toContain("/etc/hosts");
      expect(expanded.text).toContain("/README.md");
      expect(expanded.text).toContain("`code`/foo");
      expect(expanded.text).toContain("[a](b)/foo");
      expect(expanded.text).toContain("/\u2060clear");
      expect(expanded.text).toContain("，/\u2060compact");
      expect(expanded.text).not.toContain("/\u2060etc");
      expect(expanded.text).not.toContain("/\u2060README.md");
      expect(expanded.text).not.toContain("`code`/\u2060foo");
      expect(expanded.text).not.toContain("[a](b)/\u2060foo");
    }
  });

  it("returns clear errors on missing required params, unknown params, duplicates, unclosed parens/quotes", () => {
    const strictReview = makeReviewCommand({
      parameters: [
        { name: "审查对象", description: "", defaultValue: "", required: true },
        { name: "检查方向", description: "", defaultValue: "性能", required: false },
      ],
    });

    const missing = expandCustomCommandsInPrompt({ prompt: "/review()", commands: [strictReview] });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error).toContain("审查对象");

    const missingBare = expandCustomCommandsInPrompt({
      prompt: "/review",
      commands: [strictReview],
    });
    expect(missingBare.ok).toBe(false);

    const unknown = expandCustomCommandsInPrompt({
      prompt: "/review(方向=性能)",
      commands: [strictReview],
    });
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.error).toContain("方向");

    const duplicate = expandCustomCommandsInPrompt({
      prompt: "/review(模块A, 审查对象=模块B)",
      commands: [strictReview],
    });
    expect(duplicate.ok).toBe(false);

    const posAfterKw = expandCustomCommandsInPrompt({
      prompt: "/review(检查方向=性能, 模块A)",
      commands: [strictReview],
    });
    expect(posAfterKw.ok).toBe(false);

    const unclosedParen = expandCustomCommandsInPrompt({
      prompt: "/review(模块A, 性能",
      commands: [strictReview],
    });
    expect(unclosedParen.ok).toBe(false);

    const unclosedQuote = expandCustomCommandsInPrompt({
      prompt: '/review("模块A, 性能)',
      commands: [strictReview],
    });
    expect(unclosedQuote.ok).toBe(false);
  });
});

describe("detectActiveCustomCommandCall", () => {
  it("tracks the active parameter for positional and keyword arguments", () => {
    const review = makeReviewCommand();

    const first = detectActiveCustomCommandCall({
      text: "/review()",
      cursor: "/review(".length,
      commands: [review],
    });
    expect(first?.activeParameter?.name).toBe("审查对象");

    const second = detectActiveCustomCommandCall({
      text: "/review(文件引用, )",
      cursor: "/review(文件引用, ".length,
      commands: [review],
    });
    expect(second?.activeParameter?.name).toBe("检查方向");
    expect(second?.providedParameterNames.has("审查对象")).toBe(true);

    const keyword = detectActiveCustomCommandCall({
      text: "/review(检查方向=性能)",
      cursor: "/review(检查方向=性能".length,
      commands: [review],
    });
    expect(keyword?.activeParameter?.name).toBe("检查方向");
  });
});

describe("custom command invocation snapshots and display reconstruction", () => {
  it("records multiple same-name invocations in mixed text and reconstructs original text and per-call details without duplicating expanded text", () => {
    const review = makeReviewCommand();
    const original = "先 /review(前端)，再 /review(服务端, 性能)，暂时别改代码";
    const expanded = expandCustomCommandsInPrompt({
      prompt: `  ${original}  `,
      commands: [review],
    });
    expect(expanded.ok).toBe(true);
    if (!expanded.ok) return;

    const trimmed = trimExpandedCustomCommands(expanded.text, expanded.invocations);
    expect(trimmed.text).toBe(
      "先 请对 前端 进行审查，重点关注 正确性与边界，再 请对 服务端 进行审查，重点关注 性能，暂时别改代码",
    );

    const prefixedText = `Ultrathink:\n${trimmed.text}`;
    const shifted = shiftCustomCommandInvocationsForPrefixedText(
      trimmed.text,
      prefixedText,
      trimmed.invocations,
    );
    const resolved = resolveCustomCommandInvocations(prefixedText, shifted);
    expect(resolved.originalText).toBe(`Ultrathink:\n${original}`);
    expect(resolved.invocations).toHaveLength(2);
    expect(resolved.invocations[0]).toMatchObject({
      commandName: "review",
      rawInvocation: "/review(前端)",
      expandedPrompt: "请对 前端 进行审查，重点关注 正确性与边界",
      parameters: [
        { name: "审查对象", value: "前端", source: "provided" },
        { name: "检查方向", value: "正确性与边界", source: "default" },
      ],
    });
    expect(resolved.invocations[1]).toMatchObject({
      commandName: "review",
      rawInvocation: "/review(服务端, 性能)",
      expandedPrompt: "请对 服务端 进行审查，重点关注 性能",
      parameters: [
        { name: "审查对象", value: "服务端", source: "provided" },
        { name: "检查方向", value: "性能", source: "provided" },
      ],
    });

    const display = buildCustomCommandDisplayMarkdown(prefixedText, resolved.invocations);
    expect(display.token).toBe("0");
    expect(display.markdown).toContain(
      `](t3-custom-command://v1/0/${resolved.invocations[0]!.id})`,
    );
    expect(display.markdown).toContain(
      `](t3-custom-command://v1/0/${resolved.invocations[1]!.id})`,
    );
    expect(
      parseCustomCommandHref(`t3-custom-command://v1/0/${resolved.invocations[0]!.id}`),
    ).toEqual({
      token: "0",
      invocationId: resolved.invocations[0]!.id,
    });
  });

  it("avoids synthetic link token collisions and falls back cleanly on invalid spans", () => {
    const review = makeReviewCommand();
    const prompt = "不要把 [fake](t3-custom-command://v1/0/cmd_1) 当命令，只展开 /review(前端)";
    const expanded = expandCustomCommandsInPrompt({ prompt, commands: [review] });
    expect(expanded.ok).toBe(true);
    if (!expanded.ok) return;

    const resolved = resolveCustomCommandInvocations(expanded.text, expanded.invocations);
    const display = buildCustomCommandDisplayMarkdown(expanded.text, resolved.invocations);
    expect(display.token).toBe("1");
    expect(display.markdown).toContain("[fake](t3-custom-command://v1/0/cmd_1)");
    expect(display.markdown).toContain(
      `](t3-custom-command://v1/1/${resolved.invocations[0]!.id})`,
    );

    const fallback = resolveCustomCommandInvocations("short", [
      { ...expanded.invocations[0]!, expandedStart: 0, expandedEnd: 999 },
    ]);
    expect(fallback.originalText).toBe("short");
    expect(fallback.invocations).toEqual([]);
  });

  it("preserves complete 35k+ rawInvocation and parameter values through persistence reload without truncation", () => {
    const review = makeReviewCommand();
    const longValue = "a".repeat(35_500);
    const prompt = `前文 /review(${longValue}) 后文`;
    const expanded = expandCustomCommandsInPrompt({ prompt, commands: [review] });
    expect(expanded.ok).toBe(true);
    if (!expanded.ok) return;

    expect(expanded.invocations).toHaveLength(1);
    expect(expanded.invocations[0]!.rawInvocation).toBe(`/review(${longValue})`);
    expect(expanded.invocations[0]!.rawInvocation.endsWith(")")).toBe(true);
    expect(expanded.invocations[0]!.parameters[0]?.value).toBe(longValue);

    const persisted = JSON.parse(
      JSON.stringify({ version: 1, records: [], customCommands: expanded.invocations }),
    );
    const reloaded = decodeMessageContext(persisted);
    const resolved = resolveCustomCommandInvocations(expanded.text, reloaded.customCommands);
    expect(resolved.originalText).toBe(prompt);
    expect(resolved.invocations[0]?.rawInvocation).toBe(`/review(${longValue})`);
    expect(resolved.invocations[0]?.parameters[0]?.value).toBe(longValue);
  });

  it("drops the entire snapshot instead of writing truncated or partial metadata when contract limits are exceeded", () => {
    const review = makeReviewCommand();

    // Exceeding max rawInvocation / param value chars (>120k): expanded model text stays intact, snapshot falls back cleanly.
    const hugeValue = "b".repeat(COMPOSER_CONTEXT_CUSTOM_COMMAND_RAW_MAX_CHARS + 50);
    const hugeExpanded = expandCustomCommandsInPrompt({
      prompt: `/review(${hugeValue})`,
      commands: [review],
    });
    expect(hugeExpanded.ok).toBe(true);
    if (!hugeExpanded.ok) return;
    expect(hugeExpanded.text).toContain(hugeValue);
    expect(hugeExpanded.invocations).toEqual([]);

    // Exceeding max invocation count (>50): no partial snapshot of the first 50.
    const manyPrompt = Array.from(
      { length: COMPOSER_CONTEXT_CUSTOM_COMMANDS_MAX + 1 },
      (_, idx) => `/review(item_${idx})`,
    ).join(" ");
    const manyExpanded = expandCustomCommandsInPrompt({ prompt: manyPrompt, commands: [review] });
    expect(manyExpanded.ok).toBe(true);
    if (!manyExpanded.ok) return;
    expect(manyExpanded.expandedCount).toBe(COMPOSER_CONTEXT_CUSTOM_COMMANDS_MAX + 1);
    expect(manyExpanded.invocations).toEqual([]);

    // Exceeding max parameter name length (>128): no truncated parameter name.
    const longParamName = "p".repeat(COMPOSER_CONTEXT_CUSTOM_COMMAND_PARAM_NAME_MAX_CHARS + 1);
    const longNameCommand = makeReviewCommand({
      template: `Check {{${longParamName}}}`,
      parameters: [{ name: longParamName, description: "", defaultValue: "ok", required: false }],
    });
    const longNameExpanded = expandCustomCommandsInPrompt({
      prompt: "/review(val)",
      commands: [longNameCommand],
    });
    expect(longNameExpanded.ok).toBe(true);
    if (!longNameExpanded.ok) return;
    expect(longNameExpanded.text).toBe("Check val");
    expect(longNameExpanded.invocations).toEqual([]);

    // Exceeding max parameter count (>64): no sliced parameter list.
    const manyParams = Array.from(
      { length: COMPOSER_CONTEXT_CUSTOM_COMMAND_PARAMS_MAX + 1 },
      (_, idx) => ({
        name: `p${idx}`,
        description: "",
        defaultValue: `d${idx}`,
        required: false,
      }),
    );
    const manyParamsCommand = makeReviewCommand({
      template: manyParams.map((p) => `{{${p.name}}}`).join(","),
      parameters: manyParams,
    });
    const manyParamsExpanded = expandCustomCommandsInPrompt({
      prompt: "/review",
      commands: [manyParamsCommand],
    });
    expect(manyParamsExpanded.ok).toBe(true);
    if (!manyParamsExpanded.ok) return;
    expect(manyParamsExpanded.text).toBe(manyParams.map((p) => p.defaultValue).join(","));
    expect(manyParamsExpanded.invocations).toEqual([]);
  });

  it("escapes pipes, lone carriage returns, and inner context links safely for web and mobile markdown pipelines", () => {
    const review = makeReviewCommand();

    // 1) GFM table pipe inside argument
    const tablePrompt = '| /review("a | b") |';
    const tableExpanded = expandCustomCommandsInPrompt({ prompt: tablePrompt, commands: [review] });
    expect(tableExpanded.ok).toBe(true);
    if (!tableExpanded.ok) return;
    const tableResolved = resolveCustomCommandInvocations(
      tableExpanded.text,
      tableExpanded.invocations,
    );
    const tableDisplay = buildCustomCommandDisplayMarkdown(
      tableExpanded.text,
      tableResolved.invocations,
    );
    expect(tableDisplay.markdown).toBe(
      '| [/review\\("a \\| b"\\)](t3-custom-command://v1/0/cmd_1) |',
    );

    // 2) Lone CR paragraph break inside argument
    const crPrompt = '/review("line1\r\rline2")';
    const crExpanded = expandCustomCommandsInPrompt({ prompt: crPrompt, commands: [review] });
    expect(crExpanded.ok).toBe(true);
    if (!crExpanded.ok) return;
    const crResolved = resolveCustomCommandInvocations(crExpanded.text, crExpanded.invocations);
    const crDisplay = buildCustomCommandDisplayMarkdown(crExpanded.text, crResolved.invocations);
    expect(crDisplay.markdown).not.toMatch(/[\r\n]/);
    expect(crDisplay.markdown).toBe(
      '[/review\\("line1  line2"\\)](t3-custom-command://v1/0/cmd_1)',
    );

    // 3) Inner t3-context:// reference does not get re-matched by mobile replaceComposerContextReferences
    const ctxPrompt =
      "先 /review([notes.txt](t3-context://v1/file/ctx1)) 再看 [other.txt](t3-context://v1/file/ctx2)";
    const ctxExpanded = expandCustomCommandsInPrompt({ prompt: ctxPrompt, commands: [review] });
    expect(ctxExpanded.ok).toBe(true);
    if (!ctxExpanded.ok) return;
    const ctxResolved = resolveCustomCommandInvocations(ctxExpanded.text, ctxExpanded.invocations);
    expect(ctxResolved.originalText).toBe(ctxPrompt);
    const ctxDisplay = buildCustomCommandDisplayMarkdown(ctxExpanded.text, ctxResolved.invocations);
    expect(ctxDisplay.markdown).toBe(
      "先 [/review\\(notes.txt\\)](t3-custom-command://v1/0/cmd_1) 再看 [other.txt](t3-context://v1/file/ctx2)",
    );
    const refsAfter = collectComposerContextReferences(ctxDisplay.markdown);
    expect(refsAfter.map((ref) => ref.contextId)).toEqual(["ctx2"]);
    const mobileRewritten = replaceComposerContextReferences(
      ctxDisplay.markdown,
      (ref) => `[${ref.label} (unavailable)](t3-context://v1/${ref.kind}/${ref.contextId})`,
    );
    expect(mobileRewritten).toBe(
      "先 [/review\\(notes.txt\\)](t3-custom-command://v1/0/cmd_1) 再看 [other.txt (unavailable)](t3-context://v1/file/ctx2)",
    );
  });
});
