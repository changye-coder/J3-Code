import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { COMPOSER_CONTEXT_CUSTOM_COMMAND_PARAM_NAME_MAX_CHARS, COMPOSER_CONTEXT_CUSTOM_COMMAND_PARAM_VALUE_MAX_CHARS, COMPOSER_CONTEXT_CUSTOM_COMMAND_PARAMS_MAX, COMPOSER_CONTEXT_CUSTOM_COMMAND_RAW_MAX_CHARS, COMPOSER_CONTEXT_CUSTOM_COMMANDS_MAX, COMPOSER_CONTEXT_CUSTOM_COMMANDS_MAX_SERIALIZED_CHARS, ComposerContextId, type CustomCommandInvocation, type CustomCommandInvocationParameter, type OrchestrationMessageContext } from "@t3tools/contracts/composerContext";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { composerFileLinksToPlainText } from "@t3tools/shared/composerInlineTokens";
import { SCRIPT_PUNCTUATION } from "@t3tools/shared/markdownLinks";
import { trimMessageText } from "@t3tools/shared/model";
import { isWindowsAbsolutePath } from "@t3tools/shared/path";
import { mSource, msg, type M, type Msg } from "gt-i18n";

import { RESERVED_BUILTIN_SLASH_COMMAND_NAMES } from "../slashCommandPresentation.ts";

const CUSTOM_COMMAND_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const CUSTOM_COMMAND_CALL_NAME_STICKY = /[a-z0-9][a-z0-9_-]*/iy;
const CUSTOM_COMMAND_PARAM_NAME_PATTERN = /^[\p{L}\p{N}_]+$/u;

function matchCustomCommandNameAt(text: string, startIndex: number): string | null {
  CUSTOM_COMMAND_CALL_NAME_STICKY.lastIndex = startIndex;
  const match = CUSTOM_COMMAND_CALL_NAME_STICKY.exec(text);
  return match ? match[0] : null;
}
const CUSTOM_COMMAND_PARAM_TEMPLATE_PATTERN = /\{\{\s*([\p{L}\p{N}_]+)\s*\}\}/gu;

export type CustomCommandScopeKind = "personal" | "project";

export interface CustomCommandWorkspaceScope {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
}

export interface CustomCommandParameter {
  readonly name: string;
  readonly description: string;
  readonly defaultValue: string;
  readonly required: boolean;
}

export interface CustomCommand {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly template: string;
  readonly parameters: ReadonlyArray<CustomCommandParameter>;
  readonly scope: CustomCommandScopeKind;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

export interface ComposerCustomCommandsState {
  readonly personal: ReadonlyArray<CustomCommand>;
  readonly byWorkspace: Readonly<Record<string, ReadonlyArray<CustomCommand>>>;
}

const EMPTY_CUSTOM_COMMANDS: ReadonlyArray<CustomCommand> = Object.freeze([]);

const SYNC_MODEL_PROFILES_DESCRIPTION = msg(
  "Audit enabled models, combine public benchmarks with local run stats, update a local dossier, and confirm before updating model profiles.",
);

const BUILT_IN_CUSTOM_COMMAND_DESCRIPTIONS: Readonly<Record<string, string | Msg>> = {
  "builtin:sync-model-profiles": SYNC_MODEL_PROFILES_DESCRIPTION,
};

const BUILT_IN_CUSTOM_COMMANDS: ReadonlyArray<CustomCommand> = Object.freeze([
  {
    id: "builtin:sync-model-profiles",
    name: "sync-model-profiles",
    description: mSource(SYNC_MODEL_PROFILES_DESCRIPTION),
    template: [
      "Sync collaboration model profiles for this environment:",
      "1. Call `orchestrator_capabilities` to enumerate enabled providers and models, and identify unprofiled or stale entries. If any provider reports `omittedModels > 0`, call `orchestrator_capabilities` with `search` to inspect remaining models before proposing stale-profile removal.",
      "2. Search public benchmarks, coding strengths, and cost characteristics for unprofiled or newly added models.",
      "3. Call `t3_model_profile_stats` (via `tool_search` / `tool_call` if deferred) to inspect local empirical run metrics (runs, completed, failed, interrupted, avgDurationMs).",
      "4. Write or update a human-readable Markdown dossier in a non-Git-tracked local location (for example `.plans/model-profiles.md` or user data dir; do not commit it) and show the user a concise change summary table.",
      "5. Wait for explicit user confirmation before calling `t3_model_profiles_update` to persist compact structured profiles back to server settings.",
      "",
      "Profile vocabulary:",
      "- `tier`: `fast` | `balanced` | `frontier`",
      "- `costTier`: `low` | `medium` | `high` | `payg`",
      "- `strengths`: up to 6 short tags (max 48 chars each)",
      '- `avoidFor`: optional up to 4 short tags (max 48 chars each, e.g. `["review", "trivial"]`) capturing task types or roles this model should avoid',
      "- `recommendedEffort`: optional `{ light?, standard?, heavy? }`",
      "- `note`: optional concise summary (max 120 chars; no URLs or raw benchmark dumps)",
      "- Set a key to `null` to remove a stale profile. Use `${providerInstanceId}:${model}` for instance-specific overrides or `${model}` as the shared default.",
    ].join("\n"),
    parameters: [],
    scope: "personal",
    createdAtMs: 0,
    updatedAtMs: 0,
  },
]);

export const EMPTY_COMPOSER_CUSTOM_COMMANDS_STATE: ComposerCustomCommandsState = Object.freeze({
  personal: EMPTY_CUSTOM_COMMANDS,
  byWorkspace: Object.freeze({}),
});

function normalizeScopeCwd(cwd: string): string {
  const trimmed = cwd.trim();
  if (!trimmed) return "";
  if (/^[a-zA-Z]:[\\/]?$/.test(trimmed)) {
    return `${trimmed[0]!.toLowerCase()}:/`;
  }
  if (/^[\\/]+$/.test(trimmed)) return "/";
  const posix = trimmed.replaceAll("\\", "/").replace(/\/+$/g, "");
  return isWindowsAbsolutePath(posix) ? posix.toLowerCase() : posix;
}

function customCommandWorkspaceKey(scope: CustomCommandWorkspaceScope | null): string | null {
  if (!scope || !scope.environmentId) return null;
  const normalizedCwd = normalizeScopeCwd(scope.cwd);
  if (!normalizedCwd) return null;
  return JSON.stringify([scope.environmentId, normalizedCwd]);
}

export function normalizeCustomCommandName(raw: string): string {
  return raw.trim().replace(/^\/+/, "").toLowerCase();
}

export function extractCustomCommandParameterNames(template: string): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const match of template.matchAll(CUSTOM_COMMAND_PARAM_TEMPLATE_PATTERN)) {
    const name = match[1];
    if (!name || seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  return names;
}

/**
 * Syncs parameter config with `template`:
 * - Keeps existing parameters that still appear in `template` in their current (possibly dragged) order.
 * - Appends newly introduced parameters in first-appearance order, restoring remembered config if available.
 */
export function syncCustomCommandParameters(
  template: string,
  existingParameters: ReadonlyArray<CustomCommandParameter>,
  rememberedByName?: ReadonlyMap<string, CustomCommandParameter>,
): CustomCommandParameter[] {
  const extractedNames = extractCustomCommandParameterNames(template);
  if (extractedNames.length === 0) return [];
  const extractedSet = new Set(extractedNames);
  const kept: CustomCommandParameter[] = [];
  const seen = new Set<string>();

  for (const existing of existingParameters) {
    if (!extractedSet.has(existing.name) || seen.has(existing.name)) continue;
    seen.add(existing.name);
    kept.push(existing);
  }

  for (const name of extractedNames) {
    if (seen.has(name)) continue;
    seen.add(name);
    const remembered = rememberedByName?.get(name);
    kept.push(
      remembered
        ? {
            name,
            description: remembered.description,
            defaultValue: remembered.defaultValue,
            required: remembered.required,
          }
        : {
            name,
            description: "",
            defaultValue: "",
            required: false,
          },
    );
  }

  return kept;
}

export function reorderCustomCommandParameters(
  parameters: ReadonlyArray<CustomCommandParameter>,
  fromIndex: number,
  toIndex: number,
): CustomCommandParameter[] {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= parameters.length ||
    toIndex >= parameters.length
  ) {
    return [...parameters];
  }
  const next = [...parameters];
  const [moved] = next.splice(fromIndex, 1);
  if (moved) {
    next.splice(toIndex, 0, moved);
  }
  return next;
}

export function formatCustomCommandParameterLabel(param: CustomCommandParameter): string {
  const requiredMark = param.required && param.defaultValue.length === 0 ? "*" : "";
  if (param.defaultValue.length > 0) {
    const preview =
      param.defaultValue.length > 20 ? `${param.defaultValue.slice(0, 19)}…` : param.defaultValue;
    return `${param.name}=${preview}`;
  }
  return `${param.name}${requiredMark}`;
}

export function formatCustomCommandSignature(
  command: Pick<CustomCommand, "name" | "parameters">,
): string {
  if (command.parameters.length === 0) {
    return `/${command.name}`;
  }
  const params = command.parameters.map(formatCustomCommandParameterLabel).join(", ");
  return `/${command.name}(${params})`;
}

export function formatCustomCommandInsertion(command: Pick<CustomCommand, "name" | "parameters">): {
  readonly replacement: string;
  readonly cursorOffset: number;
} {
  if (command.parameters.length === 0) {
    const replacement = `/${command.name} `;
    return { replacement, cursorOffset: replacement.length };
  }
  const prefix = `/${command.name}(`;
  return {
    replacement: `${prefix})`,
    cursorOffset: prefix.length,
  };
}

export function selectPersonalCustomCommands(
  state: ComposerCustomCommandsState,
): ReadonlyArray<CustomCommand> {
  return state.personal;
}

export function selectWorkspaceCustomCommands(
  state: ComposerCustomCommandsState,
  scope: CustomCommandWorkspaceScope | null,
): ReadonlyArray<CustomCommand> {
  const key = customCommandWorkspaceKey(scope);
  if (!key) return EMPTY_CUSTOM_COMMANDS;
  return state.byWorkspace[key] ?? EMPTY_CUSTOM_COMMANDS;
}

function sortCustomCommands(commands: ReadonlyArray<CustomCommand>): CustomCommand[] {
  return [...commands].sort(
    (left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id),
  );
}

/**
 * Returns active custom commands for the current workspace in stable order:
 * current project commands first, then personal commands not overridden by a project command.
 * Commands conflicting with `reservedNames` (built-in / aliases / active provider commands) are excluded.
 */
export function selectEffectiveCustomCommands(
  state: ComposerCustomCommandsState,
  scope: CustomCommandWorkspaceScope | null,
  reservedNames?: ReadonlySet<string>,
  resolve?: M,
): CustomCommand[] {
  const projectCommands = sortCustomCommands(selectWorkspaceCustomCommands(state, scope));
  const personalCommands = sortCustomCommands(selectPersonalCustomCommands(state));
  const seenNames = new Set<string>();
  const effective: CustomCommand[] = [];

  const isReserved = (name: string) =>
    RESERVED_BUILTIN_SLASH_COMMAND_NAMES.has(name) || reservedNames?.has(name) === true;

  for (const command of projectCommands) {
    const normalized = command.name.toLowerCase();
    if (isReserved(normalized) || seenNames.has(normalized)) continue;
    seenNames.add(normalized);
    effective.push(command);
  }
  for (const command of personalCommands) {
    const normalized = command.name.toLowerCase();
    if (isReserved(normalized) || seenNames.has(normalized)) continue;
    seenNames.add(normalized);
    effective.push(command);
  }
  for (const command of BUILT_IN_CUSTOM_COMMANDS) {
    const normalized = command.name.toLowerCase();
    if (isReserved(normalized) || seenNames.has(normalized)) continue;
    seenNames.add(normalized);
    const message = BUILT_IN_CUSTOM_COMMAND_DESCRIPTIONS[command.id];
    effective.push(
      resolve !== undefined && message !== undefined
        ? { ...command, description: resolve(message) }
        : command,
    );
  }
  return effective;
}

export interface CustomCommandDraftValidationResult {
  readonly ok: boolean;
  readonly normalizedName: string;
  readonly nameError: string | null;
  readonly templateError: string | null;
  readonly scopeError: string | null;
  readonly shadowsOtherScope: boolean;
}

export function validateCustomCommandDraft(input: {
  readonly rawName: string;
  readonly template: string;
  readonly scope: CustomCommandScopeKind;
  readonly editingId?: string | null | undefined;
  readonly state: ComposerCustomCommandsState;
  readonly workspaceScope: CustomCommandWorkspaceScope | null;
  readonly providerCommandNames?: ReadonlySet<string> | undefined;
  readonly resolve?: M | undefined;
}): CustomCommandDraftValidationResult {
  const resolve = input.resolve ?? mSource;
  const normalizedName = normalizeCustomCommandName(input.rawName);
  let nameError: string | null = null;
  let templateError: string | null = null;
  let scopeError: string | null = null;

  if (input.scope === "project" && !customCommandWorkspaceKey(input.workspaceScope)) {
    scopeError = resolve(msg("Open a project workspace to save a project-scoped command."));
  }

  if (!normalizedName) {
    nameError = resolve(msg("Enter an English command name."));
  } else if (!CUSTOM_COMMAND_NAME_PATTERN.test(normalizedName)) {
    nameError = resolve(
      msg("Use lowercase English letters, numbers, hyphens, or underscores (for example: review)."),
    );
  } else if (RESERVED_BUILTIN_SLASH_COMMAND_NAMES.has(normalizedName)) {
    nameError = resolve(
      msg`/${{ name: normalizedName }} conflicts with a built-in command or alias. Choose another name.`,
    );
  } else if (input.providerCommandNames?.has(normalizedName)) {
    nameError = resolve(
      msg`/${{ name: normalizedName }} conflicts with an active provider command. Choose another name.`,
    );
  } else {
    const sameScopeList =
      input.scope === "project"
        ? selectWorkspaceCustomCommands(input.state, input.workspaceScope)
        : selectPersonalCustomCommands(input.state);
    const duplicate = sameScopeList.find(
      (entry) => entry.name.toLowerCase() === normalizedName && entry.id !== input.editingId,
    );
    if (duplicate) {
      nameError =
        input.scope === "project"
          ? resolve(msg`/${{ name: normalizedName }} already exists in this project.`)
          : resolve(msg`/${{ name: normalizedName }} already exists in personal commands.`);
    }
  }

  if (!input.template.trim()) {
    templateError = resolve(msg("Enter prompt text for this command."));
  }

  const otherScopeList =
    input.scope === "project"
      ? selectPersonalCustomCommands(input.state)
      : selectWorkspaceCustomCommands(input.state, input.workspaceScope);
  const shadowsOtherScope =
    normalizedName.length > 0 &&
    otherScopeList.some(
      (entry) => entry.name.toLowerCase() === normalizedName && entry.id !== input.editingId,
    );

  return {
    ok: nameError === null && templateError === null && scopeError === null,
    normalizedName,
    nameError,
    templateError,
    scopeError,
    shadowsOtherScope,
  };
}

function sanitizeCustomCommandParameter(raw: unknown): CustomCommandParameter | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const name = typeof record.name === "string" ? record.name.trim() : "";
  if (!name || !CUSTOM_COMMAND_PARAM_NAME_PATTERN.test(name)) return null;
  return {
    name,
    description: typeof record.description === "string" ? record.description.trim() : "",
    defaultValue: typeof record.defaultValue === "string" ? record.defaultValue : "",
    required: record.required === true,
  };
}

function sanitizeCustomCommand(
  raw: unknown,
  forcedScope: CustomCommandScopeKind,
): CustomCommand | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const id = typeof record.id === "string" ? record.id.trim() : "";
  const name = typeof record.name === "string" ? normalizeCustomCommandName(record.name) : "";
  const template = typeof record.template === "string" ? record.template : "";
  if (!id || !CUSTOM_COMMAND_NAME_PATTERN.test(name) || !template.trim()) return null;
  if (RESERVED_BUILTIN_SLASH_COMMAND_NAMES.has(name)) return null;
  const rawParams = Array.isArray(record.parameters)
    ? record.parameters
        .map(sanitizeCustomCommandParameter)
        .filter((param): param is CustomCommandParameter => param !== null)
    : [];
  const parameters = syncCustomCommandParameters(template, rawParams);
  const createdAtMs =
    typeof record.createdAtMs === "number" && Number.isFinite(record.createdAtMs)
      ? Math.max(0, Math.floor(record.createdAtMs))
      : 0;
  const updatedAtMs =
    typeof record.updatedAtMs === "number" && Number.isFinite(record.updatedAtMs)
      ? Math.max(0, Math.floor(record.updatedAtMs))
      : createdAtMs;
  return {
    id,
    name,
    description: typeof record.description === "string" ? record.description.trim() : "",
    template,
    parameters,
    scope: forcedScope,
    createdAtMs,
    updatedAtMs,
  };
}

function sanitizeCustomCommandList(
  raw: unknown,
  scope: CustomCommandScopeKind,
): ReadonlyArray<CustomCommand> {
  if (!Array.isArray(raw)) return EMPTY_CUSTOM_COMMANDS;
  const result: CustomCommand[] = [];
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  for (const item of raw) {
    const command = sanitizeCustomCommand(item, scope);
    if (!command) continue;
    if (seenIds.has(command.id) || seenNames.has(command.name)) continue;
    seenIds.add(command.id);
    seenNames.add(command.name);
    result.push(command);
  }
  return result;
}

export function sanitizeComposerCustomCommandsState(raw: unknown): ComposerCustomCommandsState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return EMPTY_COMPOSER_CUSTOM_COMMANDS_STATE;
  }
  const record = raw as Record<string, unknown>;
  const personal = sanitizeCustomCommandList(record.personal, "personal");
  const byWorkspace: Record<string, ReadonlyArray<CustomCommand>> = {};
  if (
    record.byWorkspace &&
    typeof record.byWorkspace === "object" &&
    !Array.isArray(record.byWorkspace)
  ) {
    for (const [workspaceKey, list] of Object.entries(record.byWorkspace)) {
      const cleaned = sanitizeCustomCommandList(list, "project");
      if (cleaned.length > 0) {
        byWorkspace[workspaceKey] = cleaned;
      }
    }
  }
  return { personal, byWorkspace };
}

export function upsertCustomCommandInState(
  state: ComposerCustomCommandsState,
  workspaceScope: CustomCommandWorkspaceScope | null,
  commandInput: {
    readonly id: string;
    readonly name: string;
    readonly description: string;
    readonly template: string;
    readonly parameters: ReadonlyArray<CustomCommandParameter>;
    readonly scope: CustomCommandScopeKind;
    readonly nowMs: number;
  },
): ComposerCustomCommandsState {
  const normalizedName = normalizeCustomCommandName(commandInput.name);
  if (!CUSTOM_COMMAND_NAME_PATTERN.test(normalizedName) || !commandInput.template.trim()) {
    return state;
  }
  const workspaceKey = customCommandWorkspaceKey(workspaceScope);
  if (commandInput.scope === "project" && !workspaceKey) {
    return state;
  }

  const existingPersonal = state.personal.find((entry) => entry.id === commandInput.id);
  const existingWorkspace = workspaceKey
    ? (state.byWorkspace[workspaceKey] ?? []).find((entry) => entry.id === commandInput.id)
    : undefined;
  const previous = existingPersonal ?? existingWorkspace;

  const syncedParameters = syncCustomCommandParameters(
    commandInput.template,
    commandInput.parameters,
  ).map((param) => ({
    name: param.name,
    description: param.description.trim(),
    defaultValue: param.defaultValue,
    required: param.required,
  }));

  const nextCommand: CustomCommand = {
    id: commandInput.id,
    name: normalizedName,
    description: commandInput.description.trim(),
    template: commandInput.template,
    parameters: syncedParameters,
    scope: commandInput.scope,
    createdAtMs: previous?.createdAtMs ?? commandInput.nowMs,
    updatedAtMs: commandInput.nowMs,
  };

  let nextPersonal = state.personal.filter((entry) => entry.id !== commandInput.id);
  const nextByWorkspace: Record<string, ReadonlyArray<CustomCommand>> = { ...state.byWorkspace };
  if (workspaceKey && nextByWorkspace[workspaceKey]) {
    const filtered = nextByWorkspace[workspaceKey]!.filter((entry) => entry.id !== commandInput.id);
    if (filtered.length === 0) {
      delete nextByWorkspace[workspaceKey];
    } else {
      nextByWorkspace[workspaceKey] = filtered;
    }
  }

  if (commandInput.scope === "personal") {
    nextPersonal = [...nextPersonal.filter((entry) => entry.name !== normalizedName), nextCommand];
  } else if (workspaceKey) {
    const currentWorkspace = nextByWorkspace[workspaceKey] ?? [];
    nextByWorkspace[workspaceKey] = [
      ...currentWorkspace.filter((entry) => entry.name !== normalizedName),
      nextCommand,
    ];
  }

  return {
    personal: nextPersonal,
    byWorkspace: nextByWorkspace,
  };
}

export function deleteCustomCommandInState(
  state: ComposerCustomCommandsState,
  workspaceScope: CustomCommandWorkspaceScope | null,
  commandId: string,
  scope?: CustomCommandScopeKind,
): ComposerCustomCommandsState {
  const nextPersonal =
    scope === "project" ? state.personal : state.personal.filter((entry) => entry.id !== commandId);
  const nextByWorkspace: Record<string, ReadonlyArray<CustomCommand>> = { ...state.byWorkspace };
  if (scope !== "personal") {
    const workspaceKey = customCommandWorkspaceKey(workspaceScope);
    if (workspaceKey && nextByWorkspace[workspaceKey]) {
      const filtered = nextByWorkspace[workspaceKey]!.filter((entry) => entry.id !== commandId);
      if (filtered.length === 0) {
        delete nextByWorkspace[workspaceKey];
      } else {
        nextByWorkspace[workspaceKey] = filtered;
      }
    }
  }
  return {
    personal: nextPersonal,
    byWorkspace: nextByWorkspace,
  };
}

interface RawArgSegment {
  readonly raw: string;
  readonly start: number;
  readonly end: number;
}

type ParenthesizedScanResult =
  | {
      readonly closed: true;
      readonly closeIndex: number;
      readonly segments: ReadonlyArray<RawArgSegment>;
    }
  | {
      readonly closed: false;
      readonly reason: "unclosed-paren" | "unclosed-quote";
      readonly segments: ReadonlyArray<RawArgSegment>;
    };

function closingQuoteFor(char: string): string | null {
  switch (char) {
    case '"':
      return '"';
    case "'":
      return "'";
    case "\u201c":
      return "\u201d";
    case "\u2018":
      return "\u2019";
    default:
      return null;
  }
}

function isOpenParen(char: string): boolean {
  return char === "(" || char === "\uff08";
}

function isCloseParen(char: string): boolean {
  return char === ")" || char === "\uff09";
}

function isComma(char: string): boolean {
  return char === "," || char === "\uff0c";
}

function isEquals(char: string): boolean {
  return char === "=" || char === "\uff1d";
}

function matchAtomicBracketTokenEnd(text: string, index: number): number | null {
  if (text[index] !== "[") return null;
  if (text[index + 1] === "[") {
    const closeIndex = text.indexOf("]]", index + 2);
    return closeIndex >= 0 ? closeIndex + 2 : null;
  }
  let labelEnd = index + 1;
  while (labelEnd < text.length && text[labelEnd] !== "]" && text[labelEnd] !== "\n") {
    if (text[labelEnd] === "\\") labelEnd += 2;
    else labelEnd += 1;
  }
  if (labelEnd < text.length && text[labelEnd] === "]" && text[labelEnd + 1] === "(") {
    let destEnd = labelEnd + 2;
    let destDepth = 1;
    while (destEnd < text.length && destDepth > 0 && text[destEnd] !== "\n") {
      const dch = text[destEnd]!;
      if (dch === "\\") {
        destEnd += 2;
        continue;
      }
      if (dch === "(") destDepth += 1;
      else if (dch === ")") destDepth -= 1;
      destEnd += 1;
    }
    if (destDepth === 0) return destEnd;
  }
  return null;
}

/**
 * Scans a parenthesized argument list starting at `openParenIndex` (`(` or `（`),
 * respecting quotes (`"`, `'`, `“”`, `‘’`), nested parentheses (`()`, `（）`), atomic markdown
 * file links / context tokens, commas (`,`, `，`), and newlines.
 * Returns partial segments even when unclosed so live parameter hints can inspect them.
 */
function scanParenthesizedArguments(text: string, openParenIndex: number): ParenthesizedScanResult {
  const segments: RawArgSegment[] = [];
  let segmentStart = openParenIndex + 1;
  let index = openParenIndex + 1;
  let depth = 1;
  let activeCloseQuote: string | null = null;
  let valueStart = true;
  let seenEqualsInSegment = false;

  while (index < text.length) {
    const ch = text[index]!;
    if (activeCloseQuote !== null) {
      if (ch === "\\" && (activeCloseQuote === '"' || activeCloseQuote === "'")) {
        index += 2;
        continue;
      }
      if (ch === activeCloseQuote) {
        activeCloseQuote = null;
      }
      index += 1;
      continue;
    }

    const atomicEnd = matchAtomicBracketTokenEnd(text, index);
    if (atomicEnd !== null) {
      valueStart = false;
      index = atomicEnd;
      continue;
    }

    if (depth === 1 && valueStart) {
      if (/\s/.test(ch)) {
        index += 1;
        continue;
      }
      const closeQuote = closingQuoteFor(ch);
      if (closeQuote !== null) {
        activeCloseQuote = closeQuote;
        valueStart = false;
        index += 1;
        continue;
      }
    }

    if (isOpenParen(ch)) {
      depth += 1;
      valueStart = false;
      index += 1;
      continue;
    }

    if (isCloseParen(ch)) {
      depth -= 1;
      if (depth === 0) {
        segments.push({
          raw: text.slice(segmentStart, index),
          start: segmentStart,
          end: index,
        });
        return { closed: true, closeIndex: index, segments };
      }
      valueStart = false;
      index += 1;
      continue;
    }

    if (depth === 1 && isComma(ch)) {
      segments.push({
        raw: text.slice(segmentStart, index),
        start: segmentStart,
        end: index,
      });
      segmentStart = index + 1;
      valueStart = true;
      seenEqualsInSegment = false;
      index += 1;
      continue;
    }

    if (depth === 1 && !seenEqualsInSegment && isEquals(ch)) {
      seenEqualsInSegment = true;
      valueStart = true;
      index += 1;
      continue;
    }

    valueStart = false;
    index += 1;
  }

  segments.push({
    raw: text.slice(segmentStart, text.length),
    start: segmentStart,
    end: text.length,
  });
  return {
    closed: false,
    reason: activeCloseQuote !== null ? "unclosed-quote" : "unclosed-paren",
    segments,
  };
}

function unquoteStringToken(
  trimmed: string,
  commandName: string,
  resolve: M,
): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly error: string } {
  const open = trimmed[0]!;
  const closeQuote = closingQuoteFor(open);
  if (closeQuote === null) {
    return { ok: true, value: trimmed };
  }
  let out = "";
  let index = 1;
  let closed = false;
  while (index < trimmed.length) {
    const ch = trimmed[index]!;
    if (ch === "\\" && (closeQuote === '"' || closeQuote === "'")) {
      const next = trimmed[index + 1];
      if (next === undefined) {
        return {
          ok: false,
          error: resolve(msg`Unclosed quote in /${{ command: commandName }}.`),
        };
      }
      if (next === closeQuote || next === "\\") {
        out += next;
      } else if (next === "n") {
        out += "\n";
      } else if (next === "t") {
        out += "\t";
      } else {
        out += `\\${next}`;
      }
      index += 2;
      continue;
    }
    if (ch === closeQuote) {
      closed = true;
      index += 1;
      break;
    }
    out += ch;
    index += 1;
  }
  if (!closed) {
    return {
      ok: false,
      error: resolve(msg`Unclosed quote in /${{ command: commandName }}.`),
    };
  }
  if (trimmed.slice(index).trim().length > 0) {
    return {
      ok: false,
      error: resolve(
        msg`Unexpected text after closing quote in /${{ command: commandName }}. Separate arguments with a comma.`,
      ),
    };
  }
  return { ok: true, value: out };
}

function findTopLevelEquals(raw: string): number {
  let depth = 0;
  let activeCloseQuote: string | null = null;
  let atTokenStart = true;
  for (let index = 0; index < raw.length; index += 1) {
    const ch = raw[index]!;
    if (activeCloseQuote !== null) {
      if (ch === "\\" && (activeCloseQuote === '"' || activeCloseQuote === "'")) {
        index += 1;
        continue;
      }
      if (ch === activeCloseQuote) {
        activeCloseQuote = null;
      }
      continue;
    }
    const atomicEnd = matchAtomicBracketTokenEnd(raw, index);
    if (atomicEnd !== null) {
      atTokenStart = false;
      index = atomicEnd - 1;
      continue;
    }
    if (atTokenStart) {
      if (/\s/.test(ch)) continue;
      const closeQuote = closingQuoteFor(ch);
      if (closeQuote !== null) {
        activeCloseQuote = closeQuote;
        atTokenStart = false;
        continue;
      }
    }
    if (isOpenParen(ch)) {
      depth += 1;
      atTokenStart = false;
      continue;
    }
    if (isCloseParen(ch) && depth > 0) {
      depth -= 1;
      atTokenStart = false;
      continue;
    }
    if (depth === 0 && isEquals(ch)) {
      return index;
    }
    atTokenStart = false;
  }
  return -1;
}

function matchParameterName(
  candidate: string,
  parameters: ReadonlyArray<CustomCommandParameter>,
): CustomCommandParameter | null {
  const exact = parameters.find((param) => param.name === candidate);
  if (exact) return exact;
  const lowered = candidate.toLowerCase();
  const ciMatches = parameters.filter((param) => param.name.toLowerCase() === lowered);
  return ciMatches.length === 1 ? ciMatches[0]! : null;
}

function bindCustomCommandArguments(
  command: CustomCommand,
  rawSegments: ReadonlyArray<RawArgSegment>,
  resolve: M,
):
  | {
      readonly ok: true;
      readonly values: ReadonlyMap<string, string>;
      readonly parameters: ReadonlyArray<CustomCommandInvocationParameter>;
    }
  | { readonly ok: false; readonly error: string } {
  const isEmptyCall = rawSegments.length === 1 && rawSegments[0]!.raw.trim().length === 0;
  const segments = isEmptyCall ? [] : rawSegments;

  const assigned = new Map<string, string>();
  const explicitlyTargeted = new Set<string>();
  let positionalIndex = 0;
  let seenKeyword = false;

  for (let i = 0; i < segments.length; i += 1) {
    const raw = segments[i]!.raw;
    const trimmed = raw.trim();
    const isLast = i === segments.length - 1;

    if (trimmed.length === 0) {
      if (seenKeyword) {
        if (isLast) continue;
        return {
          ok: false,
          error: resolve(
            msg`Positional arguments cannot appear after keyword arguments in /${{ command: commandNameOf(command) }}.`,
          ),
        };
      }
      if (command.parameters.length === 0) {
        return {
          ok: false,
          error: resolve(msg`/${{ command: commandNameOf(command) }} does not accept parameters.`),
        };
      }
      if (positionalIndex >= command.parameters.length) {
        if (isLast) continue;
        return {
          ok: false,
          error: resolve(
            msg`/${{ command: commandNameOf(command) }} accepts at most ${{ max: command.parameters.length }} parameters.`,
          ),
        };
      }
      positionalIndex += 1;
      continue;
    }

    if (command.parameters.length === 0) {
      return {
        ok: false,
        error: resolve(msg`/${{ command: commandNameOf(command) }} does not accept parameters.`),
      };
    }

    const startsWithQuote = closingQuoteFor(trimmed[0]!) !== null;
    const eqIndex = startsWithQuote ? -1 : findTopLevelEquals(raw);
    const candidateKey = eqIndex >= 0 ? raw.slice(0, eqIndex).trim() : "";

    if (eqIndex >= 0 && CUSTOM_COMMAND_PARAM_NAME_PATTERN.test(candidateKey)) {
      const matchedParam = matchParameterName(candidateKey, command.parameters);
      if (!matchedParam) {
        const available = command.parameters.map((param) => param.name).join(", ");
        return {
          ok: false,
          error: resolve(
            msg`Unknown parameter "${{ param: candidateKey }}" for /${{ command: commandNameOf(command) }}. Available: ${{ available }}.`,
          ),
        };
      }
      seenKeyword = true;
      if (explicitlyTargeted.has(matchedParam.name)) {
        return {
          ok: false,
          error: resolve(
            msg`Parameter "${{ param: matchedParam.name }}" was provided more than once in /${{ command: commandNameOf(command) }}.`,
          ),
        };
      }
      explicitlyTargeted.add(matchedParam.name);
      const rightTrimmed = raw.slice(eqIndex + 1).trim();
      if (rightTrimmed.length === 0) {
        continue;
      }
      const parsedValue = unquoteStringToken(rightTrimmed, command.name, resolve);
      if (!parsedValue.ok) return parsedValue;
      assigned.set(matchedParam.name, parsedValue.value);
      continue;
    }

    if (seenKeyword) {
      return {
        ok: false,
        error: resolve(
          msg`Positional arguments cannot appear after keyword arguments in /${{ command: commandNameOf(command) }}.`,
        ),
      };
    }
    if (positionalIndex >= command.parameters.length) {
      return {
        ok: false,
        error: resolve(
          msg`/${{ command: commandNameOf(command) }} accepts at most ${{ max: command.parameters.length }} parameters.`,
        ),
      };
    }
    const targetParam = command.parameters[positionalIndex]!;
    positionalIndex += 1;
    if (explicitlyTargeted.has(targetParam.name)) {
      return {
        ok: false,
        error: resolve(
          msg`Parameter "${{ param: targetParam.name }}" was provided more than once in /${{ command: commandNameOf(command) }}.`,
        ),
      };
    }
    explicitlyTargeted.add(targetParam.name);
    const parsedValue = unquoteStringToken(trimmed, command.name, resolve);
    if (!parsedValue.ok) return parsedValue;
    assigned.set(targetParam.name, parsedValue.value);
  }

  const values = new Map<string, string>();
  const parameters: CustomCommandInvocationParameter[] = [];
  const missingRequired: string[] = [];
  for (const param of command.parameters) {
    if (assigned.has(param.name)) {
      const value = assigned.get(param.name)!;
      values.set(param.name, value);
      parameters.push({
        name: param.name,
        value,
        source: "provided",
      });
    } else if (param.defaultValue.length > 0) {
      values.set(param.name, param.defaultValue);
      parameters.push({
        name: param.name,
        value: param.defaultValue,
        source: "default",
      });
    } else if (param.required) {
      missingRequired.push(param.name);
    } else {
      values.set(param.name, "");
      parameters.push({
        name: param.name,
        value: "",
        source: "empty",
      });
    }
  }

  if (missingRequired.length > 0) {
    const list = missingRequired.join(", ");
    return {
      ok: false,
      error: resolve(
        msg`/${{ command: commandNameOf(command) }} is missing required parameter(s): ${{ params: list }}.`,
      ),
    };
  }

  return { ok: true, values, parameters };
}

function customCommandInvocationFitsContract(
  rawInvocation: string,
  parameters: ReadonlyArray<CustomCommandInvocationParameter>,
): boolean {
  if (
    rawInvocation.length > COMPOSER_CONTEXT_CUSTOM_COMMAND_RAW_MAX_CHARS ||
    parameters.length > COMPOSER_CONTEXT_CUSTOM_COMMAND_PARAMS_MAX
  ) {
    return false;
  }
  for (const parameter of parameters) {
    if (
      parameter.name.length > COMPOSER_CONTEXT_CUSTOM_COMMAND_PARAM_NAME_MAX_CHARS ||
      parameter.value.length > COMPOSER_CONTEXT_CUSTOM_COMMAND_PARAM_VALUE_MAX_CHARS
    ) {
      return false;
    }
  }
  return true;
}

function commandNameOf(command: Pick<CustomCommand, "name">): string {
  return command.name;
}

interface ProtectedSpan {
  readonly start: number;
  readonly end: number;
}

/**
 * Locates fenced code blocks, inline code spans, markdown links `[label](dest)`, and
 * `[[context:...]]` references so custom commands inside them are never expanded.
 */
function findProtectedSpans(text: string): ProtectedSpan[] {
  const spans: ProtectedSpan[] = [];
  let index = 0;

  while (index < text.length) {
    const ch = text[index]!;

    // Fenced code blocks at start of line
    if (
      (ch === "`" || ch === "~") &&
      (index === 0 || text[index - 1] === "\n") &&
      text.slice(index, index + 3) === ch.repeat(3)
    ) {
      let fenceLen = 3;
      while (text[index + fenceLen] === ch) fenceLen += 1;
      const fence = ch.repeat(fenceLen);
      const lineEnd = text.indexOf("\n", index + fenceLen);
      let closePos = -1;
      if (lineEnd >= 0) {
        let search = lineEnd + 1;
        while (search < text.length) {
          const nextNl = text.indexOf("\n", search);
          const line = nextNl >= 0 ? text.slice(search, nextNl) : text.slice(search);
          if (line.trimStart().startsWith(fence) && line.trim().replaceAll(ch, "") === "") {
            closePos = nextNl >= 0 ? nextNl + 1 : text.length;
            break;
          }
          if (nextNl < 0) break;
          search = nextNl + 1;
        }
      }
      const end = closePos >= 0 ? closePos : text.length;
      spans.push({ start: index, end });
      index = end;
      continue;
    }

    // Inline code spans
    if (ch === "`") {
      let tickCount = 1;
      while (text[index + tickCount] === "`") tickCount += 1;
      const delimiter = "`".repeat(tickCount);
      const closeIndex = text.indexOf(delimiter, index + tickCount);
      if (closeIndex >= 0) {
        const end = closeIndex + tickCount;
        spans.push({ start: index, end });
        index = end;
        continue;
      }
      index += tickCount;
      continue;
    }

    // Inline context reference `[[...]]`
    if (ch === "[" && text[index + 1] === "[") {
      const closeIndex = text.indexOf("]]", index + 2);
      if (closeIndex >= 0) {
        const end = closeIndex + 2;
        spans.push({ start: index, end });
        index = end;
        continue;
      }
    }

    // Markdown link `[label](destination)` (including serialized `@file` mentions)
    if (ch === "[") {
      let labelEnd = index + 1;
      while (labelEnd < text.length && text[labelEnd] !== "]" && text[labelEnd] !== "\n") {
        if (text[labelEnd] === "\\") labelEnd += 2;
        else labelEnd += 1;
      }
      if (labelEnd < text.length && text[labelEnd] === "]" && text[labelEnd + 1] === "(") {
        let destEnd = labelEnd + 2;
        let destDepth = 1;
        while (destEnd < text.length && destDepth > 0 && text[destEnd] !== "\n") {
          const dch = text[destEnd]!;
          if (dch === "\\") {
            destEnd += 2;
            continue;
          }
          if (dch === "(") destDepth += 1;
          else if (dch === ")") destDepth -= 1;
          destEnd += 1;
        }
        if (destDepth === 0) {
          spans.push({ start: index, end: destEnd });
          index = destEnd;
          continue;
        }
      }
    }

    index += 1;
  }

  return spans;
}

const SCRIPT_PUNCTUATION_SINGLE = new RegExp(`^${SCRIPT_PUNCTUATION.source}$`, "u");

function isValidLeadingBoundary(text: string, slashIndex: number): boolean {
  if (slashIndex === 0) return true;
  const prev = text[slashIndex - 1]!;
  return /\s/.test(prev) || SCRIPT_PUNCTUATION_SINGLE.test(prev);
}

function isValidTrailingBoundary(text: string, endIndex: number): boolean {
  if (endIndex >= text.length) return true;
  const next = text[endIndex]!;
  if (/\s/.test(next)) return true;
  if (next === "/" || next === "\\" || next === "." || next === ":" || next === "-") return false;
  return !/[\p{L}\p{N}_]/u.test(next);
}

const EXPANDED_SLASH_COMMAND_TOKEN = new RegExp(
  String.raw`(?<=^|\s|${SCRIPT_PUNCTUATION.source})\/(?=[\w:-]+(?=$|\s|${SCRIPT_PUNCTUATION.source}|[)\]}'",;:!?]|\.(?=$|\s)))`,
  "gu",
);

/**
 * Keeps slash commands inside expanded custom command output inert so neither T3 Code nor
 * providers (such as Antigravity, which scans the whole prompt) execute them accidentally.
 * Mirrors `ContextHandoffDelivery.ts`'s `/\u2060` quoting, skipping code, links, and file paths.
 */
function neutralizeExpandedSlashCommands(text: string): string {
  if (!text.includes("/")) return text;
  const protectedSpans = findProtectedSpans(text);
  if (protectedSpans.length === 0) {
    return text.replace(EXPANDED_SLASH_COMMAND_TOKEN, "/\u2060");
  }
  let spanIndex = 0;
  return text.replace(EXPANDED_SLASH_COMMAND_TOKEN, (match, offset: number) => {
    while (spanIndex < protectedSpans.length && protectedSpans[spanIndex]!.end <= offset) {
      spanIndex += 1;
    }
    const span = protectedSpans[spanIndex];
    if (span && offset >= span.start && offset < span.end) {
      return match;
    }
    return "/\u2060";
  });
}

function unneutralizeExpandedSlashCommands(text: string): string {
  return text.includes("/\u2060") ? text.replaceAll("/\u2060", "/") : text;
}

export type ExpandCustomCommandsResult =
  | {
      readonly ok: true;
      readonly text: string;
      readonly expandedCount: number;
      readonly invocations: ReadonlyArray<CustomCommandInvocation>;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly commandName: string;
    };

/**
 * Expands standalone custom command invocations in `prompt` in a single pass at send time.
 * Does not evaluate expressions, does not recursively expand nested commands, preserves plain text,
 * `@file` links, `$skill` references, and code spans, and neutralizes slash commands inside expanded text.
 */
export function expandCustomCommandsInPrompt(input: {
  readonly prompt: string;
  readonly commands: ReadonlyArray<CustomCommand>;
  readonly reservedNames?: ReadonlySet<string> | undefined;
  readonly resolve?: M | undefined;
}): ExpandCustomCommandsResult {
  const { prompt } = input;
  if (!prompt.includes("/") || input.commands.length === 0) {
    return { ok: true, text: prompt, expandedCount: 0, invocations: [] };
  }
  const resolve = input.resolve ?? mSource;
  const commandsByName = new Map<string, CustomCommand>();
  for (const command of input.commands) {
    const normalized = command.name.toLowerCase();
    if (
      RESERVED_BUILTIN_SLASH_COMMAND_NAMES.has(normalized) ||
      input.reservedNames?.has(normalized)
    ) {
      continue;
    }
    if (!commandsByName.has(normalized)) {
      commandsByName.set(normalized, command);
    }
  }
  if (commandsByName.size === 0) {
    return { ok: true, text: prompt, expandedCount: 0, invocations: [] };
  }

  const protectedSpans = findProtectedSpans(prompt);
  let spanIndex = 0;
  let output = "";
  let index = 0;
  let expandedCount = 0;
  let snapshotComplete = true;
  const invocations: CustomCommandInvocation[] = [];
  const recordInvocation = (
    commandName: string,
    rawInvocation: string,
    expandedStart: number,
    expandedEnd: number,
    parameters: ReadonlyArray<CustomCommandInvocationParameter>,
  ) => {
    if (!snapshotComplete) return;
    if (
      invocations.length >= COMPOSER_CONTEXT_CUSTOM_COMMANDS_MAX ||
      !customCommandInvocationFitsContract(rawInvocation, parameters)
    ) {
      snapshotComplete = false;
      invocations.length = 0;
      return;
    }
    invocations.push({
      id: ComposerContextId.make(`cmd_${expandedCount}`),
      commandName,
      rawInvocation,
      expandedStart,
      expandedEnd,
      parameters,
    });
  };

  while (index < prompt.length) {
    while (spanIndex < protectedSpans.length && protectedSpans[spanIndex]!.end <= index) {
      spanIndex += 1;
    }
    const currentSpan = protectedSpans[spanIndex];
    if (currentSpan && index >= currentSpan.start && index < currentSpan.end) {
      output += prompt.slice(index, currentSpan.end);
      index = currentSpan.end;
      continue;
    }

    if (prompt[index] === "/" && isValidLeadingBoundary(prompt, index)) {
      const rawName = matchCustomCommandNameAt(prompt, index + 1);
      if (rawName !== null) {
        const normalizedName = rawName.toLowerCase();
        const command = commandsByName.get(normalizedName);
        const afterNameIndex = index + 1 + rawName.length;
        const nextChar = prompt[afterNameIndex] ?? "";

        if (command && nextChar !== "/" && nextChar !== "\\" && nextChar !== ".") {
          if (isOpenParen(nextChar)) {
            const scan = scanParenthesizedArguments(prompt, afterNameIndex);
            if (!scan.closed) {
              return {
                ok: false,
                commandName: command.name,
                error:
                  scan.reason === "unclosed-quote"
                    ? resolve(msg`Unclosed quote in /${{ command: command.name }}.`)
                    : resolve(
                        msg`Unclosed parenthesis in /${{ command: command.name }}(...). Close it with ")" before sending.`,
                      ),
              };
            }
            const invocationEnd = scan.closeIndex + 1;
            if (isValidTrailingBoundary(prompt, invocationEnd)) {
              const bound = bindCustomCommandArguments(command, scan.segments, resolve);
              if (!bound.ok) {
                return { ok: false, commandName: command.name, error: bound.error };
              }
              const substituted = command.template.replace(
                CUSTOM_COMMAND_PARAM_TEMPLATE_PATTERN,
                (fullMatch, paramName: string) =>
                  bound.values.has(paramName) ? bound.values.get(paramName)! : fullMatch,
              );
              const expandedOutput = neutralizeExpandedSlashCommands(substituted);
              const expandedStart = output.length;
              output += expandedOutput;
              const expandedEnd = output.length;
              expandedCount += 1;
              recordInvocation(
                command.name,
                prompt.slice(index, invocationEnd),
                expandedStart,
                expandedEnd,
                bound.parameters,
              );
              index = invocationEnd;
              continue;
            }
          } else if (isValidTrailingBoundary(prompt, afterNameIndex)) {
            const bound = bindCustomCommandArguments(command, [], resolve);
            if (!bound.ok) {
              return { ok: false, commandName: command.name, error: bound.error };
            }
            const substituted = command.template.replace(
              CUSTOM_COMMAND_PARAM_TEMPLATE_PATTERN,
              (fullMatch, paramName: string) =>
                bound.values.has(paramName) ? bound.values.get(paramName)! : fullMatch,
            );
            const expandedOutput = neutralizeExpandedSlashCommands(substituted);
            const expandedStart = output.length;
            output += expandedOutput;
            const expandedEnd = output.length;
            expandedCount += 1;
            recordInvocation(
              command.name,
              prompt.slice(index, afterNameIndex),
              expandedStart,
              expandedEnd,
              bound.parameters,
            );
            index = afterNameIndex;
            continue;
          }
        }
      }
    }

    output += prompt[index]!;
    index += 1;
  }

  if (
    !snapshotComplete ||
    (invocations.length > 0 &&
      JSON.stringify(invocations).length > COMPOSER_CONTEXT_CUSTOM_COMMANDS_MAX_SERIALIZED_CHARS)
  ) {
    return { ok: true, text: output, expandedCount, invocations: [] };
  }

  return { ok: true, text: output, expandedCount, invocations };
}

function shiftCustomCommandInvocations(
  invocations: ReadonlyArray<CustomCommandInvocation>,
  delta: number,
): ReadonlyArray<CustomCommandInvocation> {
  if (delta === 0 || invocations.length === 0) return invocations;
  return invocations.map((invocation) => {
    const expandedStart = Math.max(0, invocation.expandedStart + delta);
    const expandedEnd = Math.max(expandedStart, invocation.expandedEnd + delta);
    return { ...invocation, expandedStart, expandedEnd };
  });
}

export function trimExpandedCustomCommands(
  expandedText: string,
  invocations: ReadonlyArray<CustomCommandInvocation>,
): {
  readonly text: string;
  readonly invocations: ReadonlyArray<CustomCommandInvocation>;
} {
  const trimmed = trimMessageText(expandedText);
  if (invocations.length === 0) {
    return { text: trimmed, invocations };
  }
  if (trimmed.length === 0) {
    return { text: "", invocations: [] };
  }
  const blankRemoved = /^\s*\n/u.exec(expandedText)?.[0].length ?? 0;
  const afterBlank = expandedText.slice(blankRemoved).trimEnd();
  const extraLeading =
    trimmed === afterBlank ? 0 : afterBlank.length - afterBlank.trimStart().length;
  const leadingRemoved = blankRemoved + extraLeading;
  return {
    text: trimmed,
    invocations: invocations.map((invocation) => {
      const expandedStart = Math.max(
        0,
        Math.min(trimmed.length, invocation.expandedStart - leadingRemoved),
      );
      const expandedEnd = Math.max(
        expandedStart,
        Math.min(trimmed.length, invocation.expandedEnd - leadingRemoved),
      );
      return { ...invocation, expandedStart, expandedEnd };
    }),
  };
}

export function shiftCustomCommandInvocationsForPrefixedText(
  baseText: string,
  prefixedText: string,
  invocations: ReadonlyArray<CustomCommandInvocation>,
): ReadonlyArray<CustomCommandInvocation> {
  if (invocations.length === 0 || baseText.length === 0) return [];
  if (prefixedText === baseText) return invocations;
  if (prefixedText.endsWith(baseText)) {
    return shiftCustomCommandInvocations(invocations, prefixedText.length - baseText.length);
  }
  return [];
}

export function withoutCustomCommandInvocationsContext(
  context: OrchestrationMessageContext | undefined,
): OrchestrationMessageContext | undefined {
  if (!context || context.customCommands === undefined) return context;
  const { customCommands: _dropped, ...rest } = context;
  if (rest.records.length === 0 && rest.guest === undefined) return undefined;
  return rest;
}

export function withCustomCommandInvocationsContext(
  context: OrchestrationMessageContext | undefined,
  invocations: ReadonlyArray<CustomCommandInvocation>,
): OrchestrationMessageContext | undefined {
  if (invocations.length === 0) {
    return withoutCustomCommandInvocationsContext(context);
  }
  return {
    ...(context ?? { version: 1 as const, records: [] }),
    customCommands: invocations,
  };
}

export interface ResolvedCustomCommandInvocation {
  readonly id: ComposerContextId;
  readonly commandName: string;
  readonly rawInvocation: string;
  readonly parameters: ReadonlyArray<CustomCommandInvocationParameter>;
  readonly expandedPrompt: string;
  readonly expandedStart: number;
  readonly expandedEnd: number;
  readonly originalStart: number;
  readonly originalEnd: number;
}

export interface ResolvedCustomCommandsPresentation {
  readonly originalText: string;
  readonly invocations: ReadonlyArray<ResolvedCustomCommandInvocation>;
}

const EMPTY_RESOLVED_INVOCATIONS: ReadonlyArray<ResolvedCustomCommandInvocation> = Object.freeze(
  [],
);

export function resolveCustomCommandInvocations(
  text: string,
  customCommands: ReadonlyArray<CustomCommandInvocation> | undefined,
): ResolvedCustomCommandsPresentation {
  if (!customCommands || customCommands.length === 0) {
    return { originalText: text, invocations: EMPTY_RESOLVED_INVOCATIONS };
  }
  let prevEnd = 0;
  for (const invocation of customCommands) {
    if (
      invocation.expandedStart < prevEnd ||
      invocation.expandedEnd < invocation.expandedStart ||
      invocation.expandedEnd > text.length
    ) {
      return { originalText: text, invocations: EMPTY_RESOLVED_INVOCATIONS };
    }
    prevEnd = invocation.expandedEnd;
  }

  let originalText = "";
  let cursor = 0;
  const invocations: ResolvedCustomCommandInvocation[] = [];
  for (const invocation of customCommands) {
    originalText += text.slice(cursor, invocation.expandedStart);
    const originalStart = originalText.length;
    originalText += invocation.rawInvocation;
    const originalEnd = originalText.length;
    invocations.push({
      id: invocation.id,
      commandName: invocation.commandName,
      rawInvocation: invocation.rawInvocation,
      parameters: invocation.parameters,
      expandedPrompt: unneutralizeExpandedSlashCommands(
        text.slice(invocation.expandedStart, invocation.expandedEnd),
      ),
      expandedStart: invocation.expandedStart,
      expandedEnd: invocation.expandedEnd,
      originalStart,
      originalEnd,
    });
    cursor = invocation.expandedEnd;
  }
  originalText += text.slice(cursor);
  return { originalText, invocations };
}

const CUSTOM_COMMAND_HREF_PREFIX = "t3-custom-command://v1/";

export function formatCustomCommandDisplayLabel(raw: string): string {
  return composerFileLinksToPlainText(
    replaceComposerContextReferences(raw, (ref) => ref.label || ref.kind),
  );
}

function escapeCustomCommandMarkdownLabel(raw: string): string {
  const compact = formatCustomCommandDisplayLabel(raw)
    .replace(/\r\n|\r|\n/g, " ")
    .trim();
  const escaped = compact.replace(/[\\[\]()|`*_~<>]/g, "\\$&");
  return escaped.length > 0 ? escaped : "/command";
}

/**
 * Rewrites only the recorded expanded spans of `expandedText` into display-only links using a
 * collision-free token so markdown renderers never guess unexpanded commands in prose or code.
 */
export function buildCustomCommandDisplayMarkdown(
  expandedText: string,
  invocations: ReadonlyArray<ResolvedCustomCommandInvocation>,
): { readonly markdown: string; readonly token: string | null } {
  if (invocations.length === 0) {
    return { markdown: expandedText, token: null };
  }
  let tokenIndex = 0;
  while (expandedText.includes(`${CUSTOM_COMMAND_HREF_PREFIX}${tokenIndex}/`)) {
    tokenIndex += 1;
  }
  const token = String(tokenIndex);
  let markdown = "";
  let cursor = 0;
  for (const invocation of invocations) {
    markdown += expandedText.slice(cursor, invocation.expandedStart);
    markdown += `[${escapeCustomCommandMarkdownLabel(invocation.rawInvocation)}](${CUSTOM_COMMAND_HREF_PREFIX}${token}/${invocation.id})`;
    cursor = invocation.expandedEnd;
  }
  markdown += expandedText.slice(cursor);
  return { markdown, token };
}

export function parseCustomCommandHref(
  href: string,
): { readonly token: string; readonly invocationId: string } | null {
  if (!href.startsWith(CUSTOM_COMMAND_HREF_PREFIX)) return null;
  const rest = href.slice(CUSTOM_COMMAND_HREF_PREFIX.length);
  const slashIndex = rest.indexOf("/");
  if (slashIndex <= 0) return null;
  const token = rest.slice(0, slashIndex);
  const invocationId = rest.slice(slashIndex + 1);
  if (!/^\d+$/.test(token) || !/^[a-z0-9_-]{1,128}$/i.test(invocationId)) return null;
  return { token, invocationId };
}

export interface ActiveCustomCommandCallHint {
  readonly command: CustomCommand;
  readonly callStart: number;
  readonly openParenIndex: number;
  readonly closeParenIndex: number | null;
  readonly activeParameterIndex: number;
  readonly activeParameter: CustomCommandParameter | null;
  readonly providedParameterNames: ReadonlySet<string>;
  readonly warning: string | null;
}

/**
 * Detects if the composer cursor is currently inside `/custom-cmd(...)` so the UI can show
 * a live parameter signature, description, default value, and required status hint.
 */
export function detectActiveCustomCommandCall(input: {
  readonly text: string;
  readonly cursor: number;
  readonly commands: ReadonlyArray<CustomCommand>;
  readonly reservedNames?: ReadonlySet<string> | undefined;
  readonly resolve?: M | undefined;
}): ActiveCustomCommandCallHint | null {
  const { text } = input;
  if (
    input.commands.length === 0 ||
    !text.includes("/") ||
    (!text.includes("(") && !text.includes("\uff08"))
  ) {
    return null;
  }
  const cursor = Math.max(0, Math.min(text.length, Math.floor(input.cursor)));
  if (cursor <= 0) return null;
  const resolve = input.resolve ?? mSource;

  const commandsByName = new Map<string, CustomCommand>();
  for (const command of input.commands) {
    if (command.parameters.length === 0) continue;
    const normalized = command.name.toLowerCase();
    if (
      RESERVED_BUILTIN_SLASH_COMMAND_NAMES.has(normalized) ||
      input.reservedNames?.has(normalized)
    ) {
      continue;
    }
    if (!commandsByName.has(normalized)) {
      commandsByName.set(normalized, command);
    }
  }
  if (commandsByName.size === 0) return null;

  const protectedSpans = findProtectedSpans(text);
  let spanIndex = 0;
  let activeMatch: ActiveCustomCommandCallHint | null = null;
  for (
    let index = text.indexOf("/");
    index !== -1 && index < cursor;
    index = text.indexOf("/", index + 1)
  ) {
    while (spanIndex < protectedSpans.length && protectedSpans[spanIndex]!.end <= index) {
      spanIndex += 1;
    }
    const currentSpan = protectedSpans[spanIndex];
    if (currentSpan && index >= currentSpan.start && index < currentSpan.end) {
      index = currentSpan.end - 1;
      continue;
    }
    if (!isValidLeadingBoundary(text, index)) {
      continue;
    }
    const rawName = matchCustomCommandNameAt(text, index + 1);
    if (rawName === null) continue;
    const command = commandsByName.get(rawName.toLowerCase());
    if (!command) continue;
    const openParenIndex = index + 1 + rawName.length;
    if (!isOpenParen(text[openParenIndex] ?? "")) continue;

    const scan = scanParenthesizedArguments(text, openParenIndex);
    const closeParenIndex = scan.closed ? scan.closeIndex : null;
    const callInnerEnd = closeParenIndex ?? text.length;
    if (cursor < openParenIndex + 1 || cursor > callInnerEnd) continue;

    // Identify which segment contains the cursor and which parameters are already provided.
    let activeSegmentIndex = scan.segments.length - 1;
    for (let s = 0; s < scan.segments.length; s += 1) {
      const seg = scan.segments[s]!;
      if (cursor >= seg.start && cursor <= seg.end) {
        activeSegmentIndex = s;
        break;
      }
    }

    const providedParameterNames = new Set<string>();
    let seenKeywordBeforeActive = false;
    let positionalBeforeActive = 0;
    let activeParameterIndex = -1;
    let warning: string | null = null;

    for (let s = 0; s < scan.segments.length; s += 1) {
      const seg = scan.segments[s]!;
      const raw = seg.raw;
      const trimmed = raw.trim();
      const startsWithQuote = trimmed.length > 0 && closingQuoteFor(trimmed[0]!) !== null;
      const eqIndex = startsWithQuote ? -1 : findTopLevelEquals(raw);
      const candidateKey = eqIndex >= 0 ? raw.slice(0, eqIndex).trim() : "";
      const isKeyword = eqIndex >= 0 && CUSTOM_COMMAND_PARAM_NAME_PATTERN.test(candidateKey);

      if (s === activeSegmentIndex) {
        if (isKeyword) {
          const matched = matchParameterName(candidateKey, command.parameters);
          if (matched) {
            activeParameterIndex = command.parameters.indexOf(matched);
          } else {
            activeParameterIndex = -1;
            warning = resolve(
              msg`Unknown parameter "${{ param: candidateKey }}" for /${{ command: command.name }}.`,
            );
          }
        } else if (seenKeywordBeforeActive) {
          activeParameterIndex = -1;
          if (trimmed.length > 0) {
            warning = resolve(
              msg`Use name=value after keyword arguments in /${{ command: command.name }}.`,
            );
          }
        } else if (positionalBeforeActive < command.parameters.length) {
          activeParameterIndex = positionalBeforeActive;
        } else {
          activeParameterIndex = -1;
          warning = resolve(
            msg`/${{ command: command.name }} accepts at most ${{ max: command.parameters.length }} parameters.`,
          );
        }
      } else {
        if (isKeyword) {
          if (s < activeSegmentIndex) seenKeywordBeforeActive = true;
          const matched = matchParameterName(candidateKey, command.parameters);
          if (matched && raw.slice(eqIndex + 1).trim().length > 0) {
            providedParameterNames.add(matched.name);
          }
        } else {
          if (s < activeSegmentIndex) {
            if (!seenKeywordBeforeActive && positionalBeforeActive < command.parameters.length) {
              if (trimmed.length > 0) {
                providedParameterNames.add(command.parameters[positionalBeforeActive]!.name);
              }
              positionalBeforeActive += 1;
            }
          }
        }
      }
    }

    activeMatch = {
      command,
      callStart: index,
      openParenIndex,
      closeParenIndex,
      activeParameterIndex,
      activeParameter:
        activeParameterIndex >= 0 ? (command.parameters[activeParameterIndex] ?? null) : null,
      providedParameterNames,
      warning,
    };
  }

  return activeMatch;
}
