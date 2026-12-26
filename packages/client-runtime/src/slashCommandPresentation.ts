import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ServerProviderSlashCommand } from "@t3tools/contracts/server";
import { normalizeSearchQuery, scoreQueryMatch } from "@t3tools/shared/searchRanking";
import { USAGE_LIMITS_COMMAND } from "@t3tools/shared/usageLimits";
import { mSource, msg, type M, type Msg } from "gt-i18n";

export type SlashCommandSourceKind = "builtin" | "custom-project" | "custom-personal" | "provider";

export interface SlashCommandSourceCopy {
  readonly badge: string;
  readonly explanation: string;
}

export interface ProviderSlashCommandPresentation {
  readonly sourceKind: "builtin" | "provider";
  readonly description: string;
  readonly aliases: ReadonlyArray<string>;
  readonly isLocalized: boolean;
  readonly providerDisplayName: string | null;
  readonly originalDescription: string | null;
  readonly inputHint: string | null;
}

/**
 * Reserved app built-in slash command names and aliases that custom commands must never shadow.
 */
export const RESERVED_BUILTIN_SLASH_COMMAND_NAMES: ReadonlySet<string> = new Set([
  "model",
  "side",
  "btw",
  "clear",
  USAGE_LIMITS_COMMAND.name,
  "usage",
  "skill",
]);

export const BUILTIN_SLASH_COMMAND_ALIASES: Readonly<Record<string, ReadonlyArray<string>>> = {
  side: ["btw"],
  btw: ["side"],
  [USAGE_LIMITS_COMMAND.name]: ["usage"],
};

const SLASH_COMMAND_SOURCE_MESSAGES: Record<
  SlashCommandSourceKind,
  {
    readonly badge: string | Msg;
    readonly explanation: string | Msg;
  }
> = {
  builtin: {
    badge: msg({ context: "slash command source badge" })`Built-in`,
    explanation: msg("Built into the app and handled locally."),
  },
  "custom-project": {
    badge: msg({ context: "slash command source badge" })`Project`,
    explanation: msg("Custom prompt command saved locally for this project."),
  },
  "custom-personal": {
    badge: msg({ context: "slash command source badge" })`Personal`,
    explanation: msg("Custom prompt command saved locally for all projects."),
  },
  provider: {
    badge: msg({ context: "slash command source badge" })`Provider`,
    explanation: msg("Provided directly by the active provider."),
  },
};

export function getSlashCommandSourceCopy(
  kind: SlashCommandSourceKind,
  resolve: M = mSource,
): SlashCommandSourceCopy {
  const entry = SLASH_COMMAND_SOURCE_MESSAGES[kind];
  return {
    badge: resolve(entry.badge),
    explanation: resolve(entry.explanation),
  };
}

interface VerifiedProviderCommandSpec {
  readonly drivers?: ReadonlyArray<string>;
  readonly allowEmptyDescription?: boolean;
  readonly descriptionPattern: RegExp;
  readonly description: string | Msg;
  readonly sourceKind?: "builtin" | "provider";
  readonly aliases?: ReadonlyArray<string>;
}

/**
 * Verifiable official built-in and common provider slash commands.
 * Unknown commands or mismatched descriptions are never overridden and keep their original text.
 */
const VERIFIED_PROVIDER_COMMANDS: Readonly<Record<string, VerifiedProviderCommandSpec>> = {
  [USAGE_LIMITS_COMMAND.name]: {
    allowEmptyDescription: true,
    descriptionPattern: /usage limit/i,
    description: msg("Show this provider's usage limits"),
    sourceKind: "builtin",
    aliases: ["usage"],
  },
  compact: {
    allowEmptyDescription: true,
    descriptionPattern:
      /compact|summariz|condens|reduce context|free up.*context|conversation history/i,
    description: msg("Summarize the conversation and reduce context usage"),
  },
  goal: {
    drivers: ["codex", "antigravity"],
    allowEmptyDescription: true,
    descriptionPattern: /goal|working toward|overnight|until.*done|long-running/i,
    description: msg("Set a goal the agent keeps working toward until it is done"),
  },
  feedback: {
    drivers: ["codex"],
    allowEmptyDescription: true,
    descriptionPattern: /feedback|logs to openai/i,
    description: msg("Send this thread and Codex logs to OpenAI"),
  },
  clear: {
    descriptionPattern: /clear|reset|new conversation|conversation history/i,
    description: msg("Clear conversation history"),
  },
  plan: {
    drivers: ["claudeAgent", "antigravity", "cursor", "codex"],
    descriptionPattern: /\bplan\b|step-by-step/i,
    description: msg("Plan changes step by step before implementing"),
  },
  review: {
    drivers: ["claudeAgent", "codex", "opencode"],
    descriptionPattern: /review|pull request|changes|diff/i,
    description: msg("Review code changes or a pull request"),
  },
  init: {
    drivers: ["claudeAgent", "codex", "opencode", "antigravity"],
    descriptionPattern: /claude\.md|agents\.md|initializ|project/i,
    description: msg("Initialize project instructions for this repository"),
  },
  context: {
    drivers: ["claudeAgent", "codex", "pi"],
    descriptionPattern: /context|token|usage/i,
    description: msg("Inspect current conversation context usage"),
  },
  cost: {
    drivers: ["claudeAgent", "opencode"],
    descriptionPattern: /cost|token|spend/i,
    description: msg("Show token usage and estimated cost for this session"),
  },
  status: {
    drivers: ["claudeAgent", "codex", "opencode"],
    descriptionPattern: /status|version|account|session/i,
    description: msg("Show current session and provider status"),
  },
  help: {
    drivers: ["claudeAgent", "codex", "opencode", "pi", "antigravity"],
    descriptionPattern: /help|command|usage/i,
    description: msg("Show available commands and usage help"),
  },
  doctor: {
    drivers: ["claudeAgent", "opencode"],
    descriptionPattern: /doctor|diagnos|health|install/i,
    description: msg("Check provider installation and environment health"),
  },
  memory: {
    drivers: ["claudeAgent"],
    descriptionPattern: /memory|claude\.md/i,
    description: msg("View or edit persistent memory files"),
  },
  mcp: {
    drivers: ["claudeAgent", "codex", "opencode"],
    descriptionPattern: /mcp|server/i,
    description: msg("Inspect or manage connected MCP servers"),
  },
  permissions: {
    drivers: ["claudeAgent"],
    descriptionPattern: /permission|allow|deny/i,
    description: msg("View or update tool permissions"),
  },
  "reload-skills": {
    drivers: ["claudeAgent", "codex", "opencode"],
    descriptionPattern: /reload|skill/i,
    description: msg("Reload workspace skills"),
  },
  "reload-plugins": {
    drivers: ["claudeAgent", "codex", "opencode"],
    descriptionPattern: /reload|plugin/i,
    description: msg("Reload installed plugins"),
  },
  schedule: {
    drivers: ["antigravity", "claudeAgent"],
    descriptionPattern: /schedule|timer|cron|recurring/i,
    description: msg("Run a task on a recurring schedule or timer"),
  },
  browser: {
    drivers: ["antigravity"],
    descriptionPattern: /browser|web/i,
    description: msg("Browse or interact with web pages"),
  },
  learn: {
    drivers: ["antigravity"],
    descriptionPattern: /learn|persist|future tasks/i,
    description: msg("Save a workflow or preference for future tasks"),
  },
  boost: {
    drivers: ["antigravity"],
    descriptionPattern: /boost|deep thinking|rigorous/i,
    description: msg("Use deeper planning and verification for complex tasks"),
  },
  "grill-me": {
    drivers: ["antigravity"],
    descriptionPattern: /grill|interview|design decision/i,
    description: msg("Refine a plan through interactive Q&A"),
  },
  teamwork: {
    drivers: ["antigravity"],
    descriptionPattern: /team|autonomous agents/i,
    description: msg("Coordinate multiple agents on a larger project"),
  },
  "pr-comments": {
    drivers: ["claudeAgent"],
    descriptionPattern: /pull request|comment/i,
    description: msg("Fetch and review pull request comments"),
  },
  "security-review": {
    drivers: ["claudeAgent"],
    descriptionPattern: /security|vulnerab/i,
    description: msg("Audit pending changes for security issues"),
  },
  "release-notes": {
    drivers: ["claudeAgent"],
    descriptionPattern: /release note|changelog/i,
    description: msg("View recent release notes"),
  },
  export: {
    drivers: ["claudeAgent", "opencode"],
    descriptionPattern: /export|conversation/i,
    description: msg("Export the current conversation"),
  },
  rename: {
    drivers: ["claudeAgent", "opencode"],
    descriptionPattern: /rename/i,
    description: msg("Rename the current session"),
  },
  resume: {
    drivers: ["claudeAgent", "codex"],
    descriptionPattern: /resume|session/i,
    description: msg("Resume an earlier session"),
  },
  login: {
    drivers: ["claudeAgent", "antigravity", "codex"],
    descriptionPattern: /log\s*in|sign\s*in|auth/i,
    description: msg("Sign in to the provider account"),
  },
  logout: {
    drivers: ["claudeAgent", "antigravity", "codex"],
    descriptionPattern: /log\s*out|sign\s*out/i,
    description: msg("Sign out of the provider account"),
  },
  agents: {
    drivers: ["claudeAgent"],
    descriptionPattern: /agent|subagent/i,
    description: msg("Manage custom subagents"),
  },
  hooks: {
    drivers: ["claudeAgent"],
    descriptionPattern: /hook/i,
    description: msg("Inspect or configure lifecycle hooks"),
  },
  skills: {
    drivers: ["claudeAgent", "codex"],
    descriptionPattern: /skill/i,
    description: msg("List available skills"),
  },
  diff: {
    drivers: ["claudeAgent", "codex"],
    descriptionPattern: /diff|change/i,
    description: msg("Inspect current repository changes"),
  },
  "add-dir": {
    drivers: ["claudeAgent"],
    descriptionPattern: /director|workspace/i,
    description: msg("Add a working directory to this session"),
  },
};

function matchesVerifiedProviderCommand(
  command: ServerProviderSlashCommand,
  driver: ProviderDriverKind | null | undefined,
): VerifiedProviderCommandSpec | null {
  const key = command.name.trim().toLowerCase();
  if (!key || !Object.hasOwn(VERIFIED_PROVIDER_COMMANDS, key)) {
    return null;
  }
  const spec = VERIFIED_PROVIDER_COMMANDS[key]!;
  if (spec.drivers && (!driver || !spec.drivers.includes(driver))) {
    return null;
  }
  const rawDesc = command.description?.trim() ?? "";
  if (!rawDesc) {
    return spec.allowEmptyDescription ? spec : null;
  }
  return spec.descriptionPattern.test(rawDesc) ? spec : null;
}

export function resolveProviderSlashCommandPresentation(
  command: ServerProviderSlashCommand,
  options?: {
    readonly driver?: ProviderDriverKind | null | undefined;
    readonly providerDisplayName?: string | null | undefined;
    readonly resolve?: M | undefined;
  },
): ProviderSlashCommandPresentation {
  const resolve = options?.resolve ?? mSource;
  const originalDescription = command.description?.trim() || null;
  const inputHint = command.input?.hint?.trim() || null;
  const verified = matchesVerifiedProviderCommand(command, options?.driver);

  if (verified) {
    return {
      sourceKind: verified.sourceKind ?? "provider",
      description: resolve(verified.description),
      aliases: verified.aliases ?? [],
      isLocalized: true,
      providerDisplayName: options?.providerDisplayName?.trim() || null,
      originalDescription,
      inputHint,
    };
  }

  return {
    sourceKind: "provider",
    description: originalDescription ?? inputHint ?? resolve(msg("Run provider command")),
    aliases: [],
    isLocalized: false,
    providerDisplayName: options?.providerDisplayName?.trim() || null,
    originalDescription,
    inputHint,
  };
}

const PROVIDER_COMMAND_PRIORITY: Readonly<Record<string, number>> = {
  [USAGE_LIMITS_COMMAND.name]: 0,
  compact: 1,
  goal: 2,
  feedback: 3,
};

export function compareProviderSlashCommands(
  left: Pick<ServerProviderSlashCommand, "name">,
  right: Pick<ServerProviderSlashCommand, "name">,
): number {
  const leftName = left.name.trim().toLowerCase();
  const rightName = right.name.trim().toLowerCase();
  const leftRank = PROVIDER_COMMAND_PRIORITY[leftName] ?? 100;
  const rightRank = PROVIDER_COMMAND_PRIORITY[rightName] ?? 100;
  if (leftRank !== rightRank) return leftRank - rightRank;
  return leftName.localeCompare(rightName);
}

export function collectReservedSlashCommandNames(
  providerSlashCommands: ReadonlyArray<Pick<ServerProviderSlashCommand, "name">> = [],
): ReadonlySet<string> {
  const reserved = new Set<string>(RESERVED_BUILTIN_SLASH_COMMAND_NAMES);
  for (const command of providerSlashCommands) {
    const normalized = command.name.trim().toLowerCase();
    if (normalized) reserved.add(normalized);
  }
  return reserved;
}

const ASCII_PRINTABLE_PATTERN = /^[\x20-\x7e]+$/;

/**
 * Matches `/` commands strictly by English command name and aliases (never by localized description).
 * Lower score is better; returns `null` when there is no match.
 */
export function scoreEnglishSlashCommandQuery(input: {
  readonly name: string;
  readonly aliases?: ReadonlyArray<string> | undefined;
  readonly query: string;
}): number | null {
  const normalizedQuery = normalizeSearchQuery(input.query, { trimLeadingPattern: /^\/+/ });
  if (!normalizedQuery) return 0;
  if (!ASCII_PRINTABLE_PATTERN.test(normalizedQuery)) {
    return null;
  }

  const scores: number[] = [];
  const nameScore = scoreQueryMatch({
    value: input.name.trim().toLowerCase(),
    query: normalizedQuery,
    exactBase: 0,
    prefixBase: 2,
    boundaryBase: 4,
    includesBase: 6,
    fuzzyBase: 100,
    boundaryMarkers: ["-", "_", "/"],
  });
  if (nameScore !== null) {
    scores.push(nameScore);
  }

  for (const alias of input.aliases ?? []) {
    const aliasScore = scoreQueryMatch({
      value: alias.trim().toLowerCase(),
      query: normalizedQuery,
      exactBase: 1,
      prefixBase: 3,
      boundaryBase: 5,
      includesBase: 7,
      fuzzyBase: 108,
      boundaryMarkers: ["-", "_", "/"],
    });
    if (aliasScore !== null) {
      scores.push(aliasScore);
    }
  }

  return scores.length > 0 ? Math.min(...scores) : null;
}
