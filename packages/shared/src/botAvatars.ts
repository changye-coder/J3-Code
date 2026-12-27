import { BOT_AVATAR_CUSTOM_DATA_URL_MAX_CHARS, BOT_AVATAR_PRESET_IDS, type BotAvatarConfig, type BotAvatarPresetId, type BotMemoryMode, type BotModelBinding, type BotRoleKind } from "@t3tools/contracts/bot";
import type { ProviderOptionSelection } from "@t3tools/contracts/model";

export { BOT_AVATAR_PRESET_IDS };

const MODEL_AVATAR_RULES: ReadonlyArray<readonly [RegExp, BotAvatarPresetId]> = [
  [/claude/i, "claude"],
  [/deepseek/i, "deepseek"],
  [/gemini/i, "gemini"],
  [/grok/i, "grok"],
  [/kimi|moonshot/i, "kimi"],
  [/(?:^|[^a-z0-9])glm(?:[^a-z0-9]|$)/i, "glm"],
  [/qwen/i, "qwen"],
  [/minimax/i, "minimax"],
  [/muse/i, "muse"],
  [/(?:^|[^a-z0-9])(?:gpt|chatgpt|codex|o1|o3|o4)(?:[^a-z0-9]|$)/i, "chatgpt"],
];

const DRIVER_AVATAR_PRESETS: Readonly<Record<string, BotAvatarPresetId>> = {
  claudeagent: "claude",
  anthropic: "claude",
  codex: "chatgpt",
  openai: "chatgpt",
  antigravity: "gemini",
  grok: "grok",
  muse: "muse",
};

/** Resolves a model slug to one of the ten preset avatars, then falls back to the provider driver. */
export function resolveModelBotAvatarPresetId(input: {
  readonly model?: string | null | undefined;
  readonly driver?: string | null | undefined;
}): BotAvatarPresetId | null {
  const slug = input.model?.trim().toLowerCase() ?? "";
  if (slug.length > 0) {
    for (const [pattern, presetId] of MODEL_AVATAR_RULES) {
      if (pattern.test(slug)) return presetId;
    }
  }
  const driver = input.driver?.trim().toLowerCase() ?? "";
  return driver.length > 0 && Object.hasOwn(DRIVER_AVATAR_PRESETS, driver)
    ? DRIVER_AVATAR_PRESETS[driver]!
    : null;
}

export type BotAvatarResolution =
  | { readonly source: "preset"; readonly presetId: BotAvatarPresetId }
  | { readonly source: "model"; readonly presetId: BotAvatarPresetId }
  | { readonly source: "custom"; readonly dataUrl: string }
  | { readonly source: "fallback"; readonly presetId: null };

const BOT_AVATAR_CUSTOM_DATA_URL_PATTERN =
  /^data:image\/(?:png|webp|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;
const BOT_AVATAR_SERVER_PATH_PATTERN = /^\/api\/bot-avatars\/[0-9a-f]{64}\.(?:png|jpg|webp)$/;

/** Server-stored custom avatars are compact paths served by the owning environment. */
export function isBotAvatarServerPath(value: string): boolean {
  return BOT_AVATAR_SERVER_PATH_PATTERN.test(value.trim());
}

function validCustomAvatarSource(value: string | undefined): string | null {
  const trimmed = value?.trim();
  if (trimmed === undefined || trimmed.length === 0) return null;
  if (isBotAvatarServerPath(trimmed)) return trimmed;
  if (
    trimmed.length > BOT_AVATAR_CUSTOM_DATA_URL_MAX_CHARS ||
    !BOT_AVATAR_CUSTOM_DATA_URL_PATTERN.test(trimmed)
  ) {
    return null;
  }
  return trimmed;
}

/** Resolves the visual base for a Bot avatar: explicit preset, model match, or custom avatar source. */
export function resolveBotAvatarPreset(
  avatar: BotAvatarConfig | null | undefined,
  modelSelection?: {
    readonly model?: string | null | undefined;
    readonly driver?: string | null | undefined;
  } | null,
): BotAvatarResolution {
  const mode = avatar?.mode ?? "model";
  if (mode === "custom") {
    const serverPath =
      avatar?.customAvatarPath !== undefined && isBotAvatarServerPath(avatar.customAvatarPath)
        ? avatar.customAvatarPath.trim()
        : null;
    const dataUrl = serverPath ?? validCustomAvatarSource(avatar?.customDataUrl);
    return dataUrl === null
      ? { source: "fallback", presetId: null }
      : { source: "custom", dataUrl };
  }
  if (mode === "preset") {
    return avatar?.presetId !== undefined
      ? { source: "preset", presetId: avatar.presetId }
      : { source: "fallback", presetId: null };
  }
  const presetId = resolveModelBotAvatarPresetId({
    model: modelSelection?.model,
    driver: modelSelection?.driver,
  });
  return presetId === null ? { source: "fallback", presetId: null } : { source: "model", presetId };
}

export interface BotAutoBadgeItem {
  readonly id: string;
  readonly avatar?: BotAvatarConfig | null | undefined;
  readonly model?: string | null | undefined;
  readonly driver?: string | null | undefined;
  readonly badgeText?: string | null | undefined;
}

export interface ResolvedBotAutoBadge {
  readonly id: string;
  readonly badgeText: string | null;
  readonly autoBadge: boolean;
}

/** Shared predicate for effort-related model option keys allowed on Bot-bound threads. */
export const isBotEffortOptionKey = (key: string): boolean =>
  /^(reasoning[_-]?effort|effort|thought[_-]?level|thinking(?:[_-]?(?:level|effort|budget|tokens|mode))?)$/i.test(
    key,
  );

/** Bot-bound models may only expose effort options; the server rejects or ignores other picks. */
export function botEditableOptionDescriptors<T extends { readonly id: string }>(
  descriptors: ReadonlyArray<T>,
  input: { readonly botBound: boolean },
): ReadonlyArray<T> {
  return input.botBound
    ? descriptors.filter((descriptor) => isBotEffortOptionKey(descriptor.id))
    : descriptors;
}

/** Keeps a Bot's baseline non-effort options while applying only effort picks. */
export function filterBotEffortOptionSelection(
  baseline: ReadonlyArray<ProviderOptionSelection> | null | undefined,
  candidate: ReadonlyArray<ProviderOptionSelection> | null | undefined,
): ReadonlyArray<ProviderOptionSelection> | undefined {
  const preservedNonEffort = (baseline ?? []).filter((option) => !isBotEffortOptionKey(option.id));
  const nextEffort = (candidate ?? []).filter((option) => isBotEffortOptionKey(option.id));
  const merged = [...preservedNonEffort, ...nextEffort];
  return merged.length > 0 ? merged : undefined;
}

/**
 * Keeps explicit badge text and, when two or more items share the same visual base without one,
 * assigns stable `1`, `2`, … badges in input order.
 */
export function resolveBotAutoBadges(
  items: ReadonlyArray<BotAutoBadgeItem>,
): ReadonlyArray<ResolvedBotAutoBadge> {
  const resolved = items.map((item) => {
    const explicit = (item.badgeText ?? item.avatar?.badgeText ?? "").trim();
    const resolution = resolveBotAvatarPreset(item.avatar, {
      model: item.model,
      driver: item.driver,
    });
    const baseKey =
      resolution.source === "preset" || resolution.source === "model"
        ? `preset:${resolution.presetId}`
        : resolution.source === "custom"
          ? `custom:${resolution.dataUrl}`
          : `fallback:${(item.model ?? "").trim().toLowerCase()}:${(item.driver ?? "").trim().toLowerCase()}`;
    return {
      id: item.id,
      badgeText: explicit.length > 0 ? explicit : null,
      baseKey,
    };
  });
  const groups = new Map<string, Array<number>>();
  for (const [index, item] of resolved.entries()) {
    const group = groups.get(item.baseKey);
    if (group === undefined) groups.set(item.baseKey, [index]);
    else group.push(index);
  }
  const counters = new Map<string, number>();
  return resolved.map((item) => {
    if (item.badgeText !== null) {
      return { id: item.id, badgeText: item.badgeText, autoBadge: false };
    }
    const group = groups.get(item.baseKey)!;
    if (group.length < 2) {
      return { id: item.id, badgeText: null, autoBadge: false };
    }
    const next = (counters.get(item.baseKey) ?? 0) + 1;
    counters.set(item.baseKey, next);
    return { id: item.id, badgeText: String(next), autoBadge: true };
  });
}

export type BotRoleTemplateId = "lead" | "engineer" | "reviewer" | "helper";

export interface BotRoleTemplate {
  readonly id: BotRoleTemplateId;
  readonly defaultName: string;
  readonly role: string;
  readonly roleKind: BotRoleKind;
  readonly modelBinding: BotModelBinding;
  readonly memoryMode: BotMemoryMode;
  readonly specialties: ReadonlyArray<string>;
  readonly mountedSkills: ReadonlyArray<string>;
  readonly soulDraft: string;
}

/** Starter role presets for the Bot editor's "Create from template" action. */
export const BOT_ROLE_TEMPLATES: ReadonlyArray<BotRoleTemplate> = [
  {
    id: "lead",
    defaultName: "Lead",
    role: "Project lead",
    roleKind: "lead",
    modelBinding: "fixed",
    memoryMode: "persistent",
    specialties: ["planning", "architecture", "delegation"],
    mountedSkills: [],
    soulDraft:
      "You are the project lead. Keep the project's shared memory current with milestones, architecture decisions, and risks. Break work down, delegate to the right teammate, and integrate results into one clear answer.",
  },
  {
    id: "engineer",
    defaultName: "Engineer",
    role: "Implementation",
    roleKind: "worker",
    modelBinding: "fixed",
    memoryMode: "persistent",
    specialties: ["implementation", "refactoring", "testing"],
    mountedSkills: [],
    soulDraft:
      "You are an implementation engineer. Read the surrounding code before editing, keep changes focused and idiomatic, run the relevant checks, and report what you changed and verified.",
  },
  {
    id: "reviewer",
    defaultName: "Reviewer",
    role: "Independent reviewer",
    roleKind: "worker",
    modelBinding: "fixed",
    memoryMode: "persistent",
    specialties: ["code review", "edge cases", "security"],
    mountedSkills: [],
    soulDraft:
      "You are an independent reviewer. Inspect changes read-only unless asked to fix them, focus on correctness, edge cases, and regressions, and cite concrete file and line evidence for every finding.",
  },
  {
    id: "helper",
    defaultName: "Helper",
    role: "Ephemeral helper",
    roleKind: "both",
    modelBinding: "auto",
    memoryMode: "ephemeral",
    specialties: ["research", "documentation", "i18n"],
    mountedSkills: [],
    soulDraft:
      "You are a lightweight helper for focused tasks and handoffs. Follow the project's shared memory and conventions, complete the job efficiently, and report reusable findings back to the lead without keeping personal notes.",
  },
];

export interface BotModelTemperamentHint {
  readonly presetId: BotAvatarPresetId;
  readonly label: string;
  readonly soulHint: string;
}

/** Per-model-family SOUL draft hints matching the ten finalized avatars. */
export const BOT_MODEL_TEMPERAMENT_HINTS: Readonly<
  Record<BotAvatarPresetId, BotModelTemperamentHint>
> = {
  claude: {
    presetId: "claude",
    label: "Claude",
    soulHint:
      "Write with clear structure and careful reasoning; explain trade-offs briefly before acting and preserve existing intent.",
  },
  chatgpt: {
    presetId: "chatgpt",
    label: "ChatGPT",
    soulHint:
      "Be direct and execution-focused; turn ambiguity into a concrete plan, then verify each step with evidence.",
  },
  gemini: {
    presetId: "gemini",
    label: "Gemini",
    soulHint:
      "Leverage broad context: scan related files and data before deciding, and call out assumptions that need confirmation.",
  },
  deepseek: {
    presetId: "deepseek",
    label: "DeepSeek",
    soulHint:
      "Think step by step on tricky logic and keep solutions economical; prefer small, well-tested changes over broad rewrites.",
  },
  grok: {
    presetId: "grok",
    label: "Grok",
    soulHint:
      "Be candid and concise; question shaky assumptions early and propose pragmatic alternatives with clear reasoning.",
  },
  kimi: {
    presetId: "kimi",
    label: "Kimi",
    soulHint:
      "Handle long context carefully: summarize what matters, keep important constraints in view, and avoid losing earlier decisions.",
  },
  glm: {
    presetId: "glm",
    label: "GLM",
    soulHint:
      "Prefer structured plans and tidy code; double-check edge cases and keep explanations compact and practical.",
  },
  qwen: {
    presetId: "qwen",
    label: "Qwen",
    soulHint:
      "Be thorough across codebases and languages; confirm requirements, cover edge cases, and summarize changes cleanly.",
  },
  minimax: {
    presetId: "minimax",
    label: "MiniMax",
    soulHint:
      "Optimize for fast, focused progress: pick the smallest correct change, verify it, and avoid unnecessary detours.",
  },
  muse: {
    presetId: "muse",
    label: "Muse",
    soulHint:
      "Bring a product-minded, design-aware perspective: keep user experience and visual polish visible while shipping solid code.",
  },
};
