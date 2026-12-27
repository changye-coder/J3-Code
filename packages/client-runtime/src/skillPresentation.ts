import { WORKSPACE_SKILL_ROOTS, WORKSPACE_SKILL_SLUG_PATTERN, type WorkspaceSkillRoot } from "@t3tools/contracts/project";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ServerProviderSkill } from "@t3tools/contracts/server";
import { formatProviderSkillDisplayName } from "@t3tools/shared/inlineSkills";
import { isWindowsAbsolutePath } from "@t3tools/shared/path";
import { mSource, msg, type M, type Msg } from "gt-i18n";

import { type ProviderSkillSourceKind, resolveProviderSkillSourceKind } from "./providerSkills.ts";

export const MAX_IMPORT_SKILL_BYTES = 256_000;

export interface SkillLocalizedOverride {
  readonly title?: string;
  readonly description?: string;
  readonly updatedAtMs: number;
}

export interface SkillSourceCopy {
  readonly badge: string;
  readonly skillBadge: string;
  readonly explanation: string;
  readonly scopeSummary: string;
}

export interface WorkspaceSkillTarget {
  readonly root: WorkspaceSkillRoot;
  readonly slug: string;
  readonly relativePath: string;
}

export interface ProviderSkillOriginInfo {
  readonly sourceKind: ProviderSkillSourceKind;
  readonly rawName: string;
  readonly rawDisplayName: string | null;
  readonly rawDescription: string | null;
  readonly path: string;
  readonly isVirtualPath: boolean;
  readonly providerName: string | null;
  readonly pluginName: string | null;
  readonly bundleName: string | null;
  readonly workspaceRelativePath: string | null;
  readonly workspaceSkillTarget: WorkspaceSkillTarget | null;
  readonly canViewInstructions: boolean;
}

export interface ProviderSkillPresentation {
  readonly title: string;
  readonly description: string;
  readonly source: "custom" | "catalog" | "original";
  readonly hasOriginalDiff: boolean;
  readonly searchTerms: ReadonlyArray<string>;
  readonly origin: ProviderSkillOriginInfo;
}

export interface ProviderProjectSkillSupport {
  readonly supported: boolean;
  readonly defaultRoot: WorkspaceSkillRoot | null;
  readonly roots: ReadonlyArray<WorkspaceSkillRoot>;
  readonly unsupportedReason: string | null;
}

export interface ParsedImportedSkill {
  readonly slug: string;
  readonly description: string;
  readonly instructions: string;
  readonly hadFrontmatter: boolean;
  readonly malformedFrontmatter: boolean;
  readonly blockedFrontmatterKeys: ReadonlyArray<string>;
  readonly droppedMetadataKeys: ReadonlyArray<string>;
}

interface KnownSkillEntry {
  readonly title: string | Msg;
  readonly description: string | Msg;
}

/** Verifiable official bundled app/plugin skill catalog (never applied to arbitrary user/MCP skills). */
const OFFICIAL_APP_SKILL_ENTRIES = {
  "computer-use": {
    title: msg({ context: "skill display name" })`Computer Use`,
    description: msg("Control desktop apps, windows, and on-screen actions directly."),
  },
  documents: {
    title: msg({ context: "skill display name" })`Documents`,
    description: msg("Create, edit, and format Word (.docx) documents."),
  },
  pdf: {
    title: msg({ context: "skill display name" })`PDF`,
    description: msg("Read, extract, merge, annotate, and generate PDF files."),
  },
  presentations: {
    title: msg({ context: "skill display name" })`Presentations`,
    description: msg("Build and edit slide decks and PowerPoint (.pptx) presentations."),
  },
  spreadsheets: {
    title: msg({ context: "skill display name" })`Spreadsheets`,
    description: msg("Create, analyze, and format Excel (.xlsx) spreadsheets."),
  },
  "excel-live-control": {
    title: msg({ context: "skill display name" })`Excel Live Control`,
    description: msg("Inspect and update live Microsoft Excel workbooks directly."),
  },
  "template-creator": {
    title: msg({ context: "skill display name" })`Template Creator`,
    description: msg("Create reusable document, slide, or spreadsheet templates."),
  },
  visualize: {
    title: msg({ context: "skill display name" })`Visualize`,
    description: msg("Generate charts, diagrams, and visual summaries from data."),
  },
} as const satisfies Record<string, KnownSkillEntry>;

type OfficialAppSkillKey = keyof typeof OFFICIAL_APP_SKILL_ENTRIES;

const OFFICIAL_APP_SKILL_ALIASES: Readonly<Record<string, OfficialAppSkillKey>> = {
  "computer-use:computer-use": "computer-use",
  "computer use": "computer-use",
  docx: "documents",
  doc: "documents",
  document: "documents",
  pptx: "presentations",
  slides: "presentations",
  presentation: "presentations",
  xlsx: "spreadsheets",
  spreadsheet: "spreadsheets",
  excel: "spreadsheets",
  "excel live control": "excel-live-control",
  "template creator": "template-creator",
};

const OFFICIAL_APP_PLUGINS = new Set([
  "anthropic-skills",
  "claude",
  "codex",
  "computer-use",
  "documents",
  "excel-live-control",
  "microsoft",
  "office",
  "openai",
  "openai-productivity",
  "pdf",
  "presentations",
  "spreadsheets",
  "template-creator",
  "visualize",
]);

/** Verifiable provider built-in/system skill catalog (requires system scope or verified built-in directory). */
const PROVIDER_SYSTEM_SKILL_ENTRIES = {
  "create-statusline": {
    title: msg({ context: "skill display name" })`Create Statusline`,
    description: msg("Configure and customize the CLI status line display."),
  },
  "skill-creator": {
    title: msg({ context: "skill display name" })`Skill Creator`,
    description: msg("Guide creation and packaging of a new reusable agent skill."),
  },
  "skill-installer": {
    title: msg({ context: "skill display name" })`Skill Installer`,
    description: msg("Install skills from curated collections or GitHub repositories."),
  },
  "create-rule": {
    title: msg({ context: "skill display name" })`Create Rule`,
    description: msg("Create persistent workspace rules and coding guidelines for the agent."),
  },
  "update-cursor-settings": {
    title: msg({ context: "skill display name" })`Update Cursor Settings`,
    description: msg("Inspect and update Cursor editor or agent configuration files."),
  },
  "migrate-to-skills": {
    title: msg({ context: "skill display name" })`Migrate to Skills`,
    description: msg("Convert legacy rules or slash commands into reusable SKILL.md skills."),
  },
  "agy-customizations": {
    title: msg({ context: "skill display name" })`Antigravity Customizations`,
    description: msg("Create and configure Antigravity skills, rules, hooks, and MCP servers."),
  },
  "antigravity-guide": {
    title: msg({ context: "skill display name" })`Antigravity Guide`,
    description: msg("Reference guide for Antigravity CLI, IDE, workflows, and configuration."),
  },
  conversations: {
    title: msg({ context: "skill display name" })`Conversations`,
    description: msg("List, inspect, rename, organize, and manage local conversations."),
  },
  "run-workflow": {
    title: msg({ context: "skill display name" })`Run Workflow`,
    description: msg("Write and run multi-agent Python workflow scripts."),
  },
  swarm_monitor: {
    title: msg({ context: "skill display name" })`Swarm Monitor`,
    description: msg("Monitor an active agent swarm and unblock stalled workers."),
  },
  swarm_pane: {
    title: msg({ context: "skill display name" })`Swarm Overview`,
    description: msg("Maintain the coordinator overview and progress timeline for a swarm."),
  },
} as const satisfies Record<string, KnownSkillEntry>;

type ProviderSystemSkillKey = keyof typeof PROVIDER_SYSTEM_SKILL_ENTRIES;

const PROVIDER_SYSTEM_SKILL_ALIASES: Readonly<Record<string, ProviderSystemSkillKey>> = {
  "create-skill": "skill-creator",
  "create-status-line": "create-statusline",
};

/** Verifiable J3 / T3 Code repository skills (requires repo/project scope plus J3/T3 metadata match). */
const J3_REPO_SKILL_ENTRIES = {
  "contribution-triage": {
    title: msg({ context: "skill display name" })`Contribution Triage`,
    description: msg(
      "Check PR eligibility against repository contribution rules and route reviews.",
    ),
  },
  "launch-video": {
    title: msg({ context: "skill display name" })`Launch Video`,
    description: msg("Build a polished feature launch video and outro from the real app."),
  },
  "record-feature-clip": {
    title: msg({ context: "skill display name" })`Record Feature Clip`,
    description: msg("Capture a short real-app demo clip or GIF for a PR or release note."),
  },
  "test-t3-app": {
    title: msg({ context: "skill display name" })`Test Web & Desktop App`,
    description: msg(
      "Verify web and desktop UI flows in the built-in browser with isolated state.",
    ),
  },
  "test-t3-mobile": {
    title: msg({ context: "skill display name" })`Test Mobile App`,
    description: msg("Verify iOS and Android flows through the Device panel with isolated state."),
  },
  "t3-workflows": {
    title: msg({ context: "skill display name" })`T3 Workflows`,
    description: msg("Author, run, and debug durable multi-step J3 Code workflows."),
  },
  "nitro-ui": {
    title: msg({ context: "skill display name" })`Nitro UI`,
    description: msg("Build and update screens in the Nitro UI mobile client."),
  },
  "nitro-ui-native-code": {
    title: msg({ context: "skill display name" })`Nitro UI Native Code`,
    description: msg("Write and maintain native Swift/Kotlin bindings for Nitro UI."),
  },
  "nitro-ui-performance": {
    title: msg({ context: "skill display name" })`Nitro UI Performance`,
    description: msg("Audit and optimize rendering and startup performance in Nitro UI."),
  },
  "nitro-ui-upgrade": {
    title: msg({ context: "skill display name" })`Nitro UI Upgrade`,
    description: msg("Upgrade Nitro UI packages and align native/JS integration."),
  },
} as const satisfies Record<string, KnownSkillEntry>;

type J3RepoSkillKey = keyof typeof J3_REPO_SKILL_ENTRIES;

const SKILL_SOURCE_MESSAGES: Record<
  ProviderSkillSourceKind,
  {
    readonly badge: string | Msg;
    readonly skillBadge: string | Msg;
    readonly explanation: string | Msg;
    readonly scopeSummary: string | Msg;
  }
> = {
  repo: {
    badge: msg({ context: "skill source badge" })`Repo`,
    skillBadge: msg("Repo Skill"),
    explanation: msg(
      "Checked into this repository (for example under .agents/skills) and available in this repository.",
    ),
    scopeSummary: msg("Applies to this repository"),
  },
  project: {
    badge: msg({ context: "skill source badge" })`Project`,
    skillBadge: msg("Project Skill"),
    explanation: msg(
      "Stored in this project's workspace folder and available only in this project.",
    ),
    scopeSummary: msg("Applies to this project"),
  },
  app: {
    badge: msg({ context: "skill source badge" })`App`,
    skillBadge: msg("App Skill"),
    explanation: msg("Provided by an installed app or plugin for the active provider."),
    scopeSummary: msg("Provided by an installed plugin"),
  },
  personal: {
    badge: msg({ context: "skill source badge" })`Personal`,
    skillBadge: msg("Personal Skill"),
    explanation: msg(
      "Installed in your personal user directory and available across all projects.",
    ),
    scopeSummary: msg("Applies across all projects"),
  },
  system: {
    badge: msg({ context: "skill source badge" })`System`,
    skillBadge: msg("System Skill"),
    explanation: msg("Built into or managed by the provider runtime."),
    scopeSummary: msg("Built into provider runtime"),
  },
  other: {
    badge: msg({ context: "skill source badge" })`Provider`,
    skillBadge: msg("Provider Skill"),
    explanation: msg("Reported directly by the active provider without a finer scope."),
    scopeSummary: msg("Reported by active provider"),
  },
};

export function getSkillSourceCopy(
  kind: ProviderSkillSourceKind,
  resolve: M = mSource,
): SkillSourceCopy {
  const entry = SKILL_SOURCE_MESSAGES[kind];
  return {
    badge: resolve(entry.badge),
    skillBadge: resolve(entry.skillBadge),
    explanation: resolve(entry.explanation),
    scopeSummary: resolve(entry.scopeSummary),
  };
}

function normalizeLookupKey(value: string | null | undefined): string {
  return value?.trim().toLowerCase().replaceAll(/\s+/g, " ") ?? "";
}

function normalizePosixPath(value: string): string {
  return value.replaceAll("\\", "/");
}

export function isVirtualSkillPath(pathValue: string): boolean {
  const lowered = pathValue.trim().toLowerCase();
  return (
    lowered.startsWith("acp://") || lowered.startsWith("pi:skill:") || lowered.startsWith("mcp://")
  );
}

const RESERVED_PLUGIN_DIR_SEGMENTS = new Set(["cache", "installed", "synced", "skills", "plugins"]);

/** Extracts verifiable plugin and bundle identifiers from real plugin directory layouts without misreporting `cache`. */
function detectVerifiablePluginOrigin(skill: Pick<ServerProviderSkill, "name" | "path">): {
  readonly pluginName: string | null;
  readonly bundleName: string | null;
} {
  const normalizedPath = normalizePosixPath(skill.path);
  const loweredPath = normalizedPath.toLowerCase();

  // Codex / Agents cache layout: /.codex/plugins/cache/<bundle>/<plugin>/<version>/skills/...
  const cachedCodexOrAgents = /\/(?:\.codex|\.agents)\/plugins\/cache\/([^/]+)\/([^/]+)\//i.exec(
    normalizedPath,
  );
  if (
    cachedCodexOrAgents?.[1] &&
    cachedCodexOrAgents[2] &&
    !RESERVED_PLUGIN_DIR_SEGMENTS.has(cachedCodexOrAgents[2].toLowerCase())
  ) {
    return {
      bundleName: cachedCodexOrAgents[1],
      pluginName: cachedCodexOrAgents[2],
    };
  }

  // Claude plugin layouts: /.claude/plugins/(cache|installed|synced)/<bundle>/<plugin>/...
  const claudePluginWithBundle =
    /\/\.claude\/plugins\/(?:cache|installed|synced)\/([^/]+)\/([^/]+)\//i.exec(normalizedPath);
  if (claudePluginWithBundle?.[1] && claudePluginWithBundle[2]) {
    const first = claudePluginWithBundle[1];
    const second = claudePluginWithBundle[2];
    if (!RESERVED_PLUGIN_DIR_SEGMENTS.has(second.toLowerCase())) {
      return { bundleName: first, pluginName: second };
    }
    if (!RESERVED_PLUGIN_DIR_SEGMENTS.has(first.toLowerCase())) {
      return { bundleName: null, pluginName: first };
    }
  }

  // Direct Codex / Agents plugin folder: /.codex/plugins/<plugin>/skills/...
  const directPlugin = /\/(?:\.codex|\.agents)\/plugins\/([^/]+)\//i.exec(normalizedPath);
  if (directPlugin?.[1] && !RESERVED_PLUGIN_DIR_SEGMENTS.has(directPlugin[1].toLowerCase())) {
    return { bundleName: null, pluginName: directPlugin[1] };
  }

  // Claude synced anthropic-skills: /.claude/skills/synced/<name>/SKILL.md or `anthropic-skills:<slug>`
  if (
    loweredPath.includes("/skills/synced/") ||
    skill.name.trim().toLowerCase().startsWith("anthropic-skills:")
  ) {
    return { bundleName: "anthropic-skills", pluginName: "anthropic-skills" };
  }

  const colonIndex = skill.name.indexOf(":");
  if (colonIndex > 0) {
    const prefix = skill.name.slice(0, colonIndex).trim();
    if (
      prefix &&
      (loweredPath.includes("/plugins/") ||
        loweredPath.includes("/.antigravity-plugin/") ||
        loweredPath.includes("/.gemini-plugin/"))
    ) {
      return { bundleName: null, pluginName: prefix };
    }
  }

  return { bundleName: null, pluginName: null };
}

function isVerifiableOfficialAppOrigin(
  skill: Pick<ServerProviderSkill, "name" | "path">,
  origin: Pick<
    ProviderSkillOriginInfo,
    "sourceKind" | "isVirtualPath" | "pluginName" | "bundleName"
  >,
): boolean {
  if (origin.sourceKind !== "app" || origin.isVirtualPath) return false;
  const loweredBundle = origin.bundleName?.toLowerCase() ?? "";
  const loweredPlugin = origin.pluginName?.toLowerCase() ?? "";
  const loweredName = skill.name.trim().toLowerCase();
  if (loweredBundle) {
    return (
      loweredBundle === "openai-bundled" ||
      loweredBundle === "openai-primary-runtime" ||
      loweredBundle === "openai-curated-remote" ||
      loweredBundle === "anthropic-skills" ||
      loweredBundle === "claude-plugins-official"
    );
  }
  return (
    OFFICIAL_APP_PLUGINS.has(loweredPlugin) ||
    loweredName === "computer-use:computer-use" ||
    loweredName.startsWith("anthropic-skills:")
  );
}

function isVerifiableProviderBuiltinPath(skillPath: string): boolean {
  const lowered = normalizePosixPath(skillPath).toLowerCase();
  return (
    lowered.includes("/.codex/skills/.system/") ||
    lowered.includes("/.cursor/skills-cursor/") ||
    lowered.includes("/antigravity-acp/builtin/skills/") ||
    lowered.includes("/antigravity-cli/skills/")
  );
}

function lookupOfficialAppEntry(candidate: string): KnownSkillEntry | null {
  if (!candidate) return null;
  if (Object.hasOwn(OFFICIAL_APP_SKILL_ENTRIES, candidate)) {
    return OFFICIAL_APP_SKILL_ENTRIES[candidate as OfficialAppSkillKey];
  }
  const alias = OFFICIAL_APP_SKILL_ALIASES[candidate];
  return alias ? OFFICIAL_APP_SKILL_ENTRIES[alias] : null;
}

function lookupSystemSkillEntry(candidate: string): KnownSkillEntry | null {
  if (!candidate) return null;
  if (Object.hasOwn(PROVIDER_SYSTEM_SKILL_ENTRIES, candidate)) {
    return PROVIDER_SYSTEM_SKILL_ENTRIES[candidate as ProviderSystemSkillKey];
  }
  const alias = PROVIDER_SYSTEM_SKILL_ALIASES[candidate];
  return alias ? PROVIDER_SYSTEM_SKILL_ENTRIES[alias] : null;
}

function matchesVerifiableJ3RepoSkill(
  skill: Pick<ServerProviderSkill, "name" | "description" | "shortDescription" | "path">,
  key: J3RepoSkillKey,
): boolean {
  const desc = `${skill.shortDescription ?? ""} ${skill.description ?? ""}`.toLowerCase();
  const normalizedPath = normalizePosixPath(skill.path).toLowerCase();
  if (key.startsWith("nitro-ui")) {
    return (
      normalizedPath.includes("/apps/mobile-nitro/.agents/skills/") ||
      desc.includes("nitro ui") ||
      desc.includes("nitro-ui")
    );
  }
  if (key === "test-t3-app" || key === "test-t3-mobile" || key === "t3-workflows") {
    return (
      desc.includes("t3 code") ||
      desc.includes("~/.t3/workflows") ||
      desc.includes("t3's") ||
      desc.includes("j3 code")
    );
  }
  return (
    desc.includes("t3 code") ||
    desc.includes("j3 code") ||
    desc.includes("macroscope") ||
    desc.includes("pr contribution policy")
  );
}

function resolveKnownSkillEntry(
  skill: ServerProviderSkill,
  origin: ProviderSkillOriginInfo,
): KnownSkillEntry | null {
  const normalizedName = normalizeLookupKey(skill.name);
  const colonIndex = normalizedName.indexOf(":");
  const suffix = colonIndex > 0 ? normalizedName.slice(colonIndex + 1) : normalizedName;

  // 1. Official bundled App/Plugin skills (verified path/bundle/plugin only).
  if (isVerifiableOfficialAppOrigin(skill, origin)) {
    const byName = lookupOfficialAppEntry(normalizedName) ?? lookupOfficialAppEntry(suffix);
    if (byName) return byName;
    const normalizedDisplayName = normalizeLookupKey(skill.displayName);
    if (normalizedDisplayName) {
      const byDisplay =
        lookupOfficialAppEntry(normalizedDisplayName) ??
        lookupOfficialAppEntry(normalizedDisplayName.replaceAll(/\s+/g, "-"));
      if (byDisplay) return byDisplay;
    }
  }

  // 2. Verifiable provider System / built-in skills.
  if (
    origin.sourceKind === "system" ||
    (!origin.isVirtualPath && isVerifiableProviderBuiltinPath(skill.path))
  ) {
    // Only match bare name (or exact known key), never arbitrary third-party `acme-tools:<slug>`.
    const byName = lookupSystemSkillEntry(normalizedName);
    if (byName) return byName;
  }

  // 3. Current J3 / T3 Code repository skills (verified by scope + J3/T3 metadata).
  if (
    (origin.sourceKind === "repo" || origin.sourceKind === "project") &&
    Object.hasOwn(J3_REPO_SKILL_ENTRIES, normalizedName)
  ) {
    const key = normalizedName as J3RepoSkillKey;
    if (matchesVerifiableJ3RepoSkill(skill, key)) {
      return J3_REPO_SKILL_ENTRIES[key];
    }
  }

  return null;
}

function computeWorkspaceRelativePath(
  skillPath: string,
  cwd: string | null | undefined,
): string | null {
  if (!cwd || !skillPath || isVirtualSkillPath(skillPath)) return null;
  const normalizedCwd = normalizePosixPath(cwd).replace(/\/+$/g, "");
  const normalizedSkill = normalizePosixPath(skillPath);
  if (!normalizedCwd) return null;
  const caseInsensitive = isWindowsAbsolutePath(cwd) || isWindowsAbsolutePath(skillPath);
  const cwdCompare = caseInsensitive ? normalizedCwd.toLowerCase() : normalizedCwd;
  const skillCompare = caseInsensitive ? normalizedSkill.toLowerCase() : normalizedSkill;
  if (!skillCompare.startsWith(`${cwdCompare}/`)) {
    return null;
  }
  const relative = normalizedSkill.slice(normalizedCwd.length + 1);
  return relative.length > 0 ? relative : null;
}

function parseWorkspaceSkillTarget(
  workspaceRelativePath: string | null,
): WorkspaceSkillTarget | null {
  if (!workspaceRelativePath) return null;
  const normalized = normalizePosixPath(workspaceRelativePath).replace(/^\/+/, "");
  for (const root of WORKSPACE_SKILL_ROOTS) {
    const prefix = `${root}/`;
    if (!normalized.startsWith(prefix)) continue;
    const rest = normalized.slice(prefix.length);
    const segments = rest.split("/");
    if (
      segments.length === 2 &&
      segments[1]?.toLowerCase() === "skill.md" &&
      segments[0] !== undefined &&
      WORKSPACE_SKILL_SLUG_PATTERN.test(segments[0])
    ) {
      return {
        root,
        slug: segments[0],
        relativePath: `${root}/${segments[0]}/SKILL.md`,
      };
    }
  }
  return null;
}

export function inspectProviderSkillOrigin(
  skill: ServerProviderSkill,
  options?: {
    readonly cwd?: string | null | undefined;
    readonly providerDisplayName?: string | null | undefined;
  },
): ProviderSkillOriginInfo {
  const sourceKind = resolveProviderSkillSourceKind(skill);
  const rawDisplayName = skill.displayName?.trim() || null;
  const rawDescription = skill.shortDescription?.trim() || skill.description?.trim() || null;
  const isVirtualPath = isVirtualSkillPath(skill.path);
  const workspaceRelativePath = computeWorkspaceRelativePath(skill.path, options?.cwd);
  const workspaceSkillTarget = parseWorkspaceSkillTarget(workspaceRelativePath);
  const { pluginName, bundleName } = detectVerifiablePluginOrigin(skill);
  return {
    sourceKind,
    rawName: skill.name,
    rawDisplayName,
    rawDescription,
    path: skill.path,
    isVirtualPath,
    providerName: options?.providerDisplayName?.trim() || null,
    pluginName,
    bundleName,
    workspaceRelativePath,
    workspaceSkillTarget,
    canViewInstructions: !isVirtualPath && skill.path.trim().length > 0,
  };
}

export function resolveProviderSkillPresentation(
  skill: ServerProviderSkill,
  options?: {
    readonly resolve?: M | undefined;
    readonly customOverride?: SkillLocalizedOverride | null | undefined;
    readonly cwd?: string | null | undefined;
    readonly providerDisplayName?: string | null | undefined;
  },
): ProviderSkillPresentation {
  const resolve = options?.resolve ?? mSource;
  const origin = inspectProviderSkillOrigin(skill, {
    cwd: options?.cwd,
    providerDisplayName: options?.providerDisplayName,
  });
  const sourceCopy = getSkillSourceCopy(origin.sourceKind, resolve);
  const catalogEntry = resolveKnownSkillEntry(skill, origin);
  const customTitle = options?.customOverride?.title?.trim() || "";
  const customDescription = options?.customOverride?.description?.trim() || "";

  const originalLabel = formatProviderSkillDisplayName(skill);
  const originalDescription = origin.rawDescription ?? "";

  const catalogTitle = catalogEntry ? resolve(catalogEntry.title) : "";
  const catalogDescription = catalogEntry ? resolve(catalogEntry.description) : "";

  const title = customTitle || catalogTitle || originalLabel;
  const description = customDescription || catalogDescription || originalDescription;
  const source: ProviderSkillPresentation["source"] =
    customTitle || customDescription ? "custom" : catalogEntry !== null ? "catalog" : "original";

  const hasOriginalDiff = title.trim().toLowerCase() !== originalLabel.trim().toLowerCase();
  const rawTerms = [
    title,
    description,
    skill.name,
    origin.rawDisplayName ?? "",
    skill.shortDescription ?? "",
    skill.description ?? "",
    sourceCopy.badge,
    sourceCopy.skillBadge,
    origin.pluginName ?? "",
    origin.bundleName ?? "",
    skill.scope ?? "",
  ];
  const seen = new Set<string>();
  const searchTerms: string[] = [];
  for (const term of rawTerms) {
    const trimmed = term.trim();
    if (!trimmed) continue;
    const lowered = trimmed.toLowerCase();
    if (seen.has(lowered)) continue;
    seen.add(lowered);
    searchTerms.push(trimmed);
  }

  return {
    title,
    description,
    source,
    hasOriginalDiff,
    searchTerms,
    origin,
  };
}

export function getProviderProjectSkillSupport(
  driverKind: ProviderDriverKind | null | undefined,
  resolve: M = mSource,
): ProviderProjectSkillSupport {
  switch (driverKind) {
    case "codex":
      return {
        supported: true,
        defaultRoot: ".agents/skills",
        roots: [".agents/skills"],
        unsupportedReason: null,
      };
    case "claudeAgent":
      return {
        supported: true,
        defaultRoot: ".claude/skills",
        roots: [".claude/skills"],
        unsupportedReason: null,
      };
    case "cursor":
      return {
        supported: true,
        defaultRoot: ".cursor/skills",
        roots: [".cursor/skills", ".agents/skills", ".claude/skills"],
        unsupportedReason: null,
      };
    case "antigravity":
      return {
        supported: true,
        defaultRoot: ".agents/skills",
        roots: [".agents/skills", ".gemini/skills"],
        unsupportedReason: null,
      };
    case "fx":
      return {
        supported: true,
        defaultRoot: ".fx/skills",
        roots: [".fx/skills", ".agents/skills", "skills"],
        unsupportedReason: null,
      };
    case "opencode":
      return {
        supported: true,
        defaultRoot: ".opencode/skills",
        roots: [".opencode/skills", ".agents/skills", ".claude/skills"],
        unsupportedReason: null,
      };
    case "pi":
      return {
        supported: true,
        defaultRoot: ".agents/skills",
        roots: [".agents/skills"],
        unsupportedReason: null,
      };
    default:
      return {
        supported: false,
        defaultRoot: null,
        roots: [],
        unsupportedReason: resolve(
          msg(
            "This provider does not load local project skill folders directly. Switch to a provider that supports workspace SKILL.md folders (such as Codex, Claude Code, Cursor, Antigravity, OpenCode, Pi, or fx).",
          ),
        ),
      };
  }
}

export function sanitizeSkillSlug(raw: string): string {
  const normalized = raw
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9_-]+/g, "-")
    .replaceAll(/-+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 64);
  if (!normalized) return "";
  return /^[a-z0-9]/.test(normalized) ? normalized : `skill-${normalized}`.slice(0, 64);
}

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === "string") return parsed.trim();
    } catch {
      return trimmed.slice(1, -1).trim();
    }
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replaceAll("''", "'").trim();
  }
  return trimmed;
}

/** Frontmatter fields that control invocation eligibility, tool restrictions, or runtime routing. */
const BEHAVIORAL_FRONTMATTER_KEYS = new Set([
  "user-invocable",
  "user_invocable",
  "disable-model-invocation",
  "disable_model_invocation",
  "allowed-tools",
  "allowed_tools",
  "disallowed-tools",
  "disallowed_tools",
  "tools",
  "context",
  "agent",
  "model",
  "hooks",
  "permissions",
  "surfaces",
  "argument-hint",
  "argument_hint",
  "paths",
  "globs",
  "always-apply",
  "alwaysapply",
  "triggers",
]);

/** Parses pasted or uploaded SKILL.md frontmatter + body and detects behavioral restrictions that cannot be silently dropped. */
export function parseImportedSkillMarkdown(
  rawText: string,
  fallbackFileName?: string,
): ParsedImportedSkill {
  const normalized = rawText.replace(/^\uFEFF/, "").replaceAll(/\r\n/g, "\n");
  const startsWithDelimiter = /^---(?:\n|$)/.test(normalized);
  const frontmatterMatch = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(normalized);
  const malformedFrontmatter = startsWithDelimiter && frontmatterMatch === null;
  let rawName = "";
  let description = "";
  let instructions = malformedFrontmatter ? "" : normalized.trim();
  const hadFrontmatter = frontmatterMatch !== null;
  const blockedKeys: string[] = [];
  const droppedKeys: string[] = [];

  if (frontmatterMatch) {
    const header = frontmatterMatch[1] ?? "";
    const lines = header.split("\n");
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index] ?? "";
      const trimmedLine = line.trim();
      if (!trimmedLine || trimmedLine.startsWith("#")) continue;
      if (/^[ \t]/.test(line)) continue;
      const colon = line.indexOf(":");
      if (colon <= 0) continue;
      const rawKey = unquoteYamlScalar(line.slice(0, colon));
      const key = rawKey.toLowerCase();
      const rest = line.slice(colon + 1).trim();

      if (key === "name" && !rawName) {
        rawName = unquoteYamlScalar(rest);
        continue;
      }
      if (key === "description" && !description) {
        if (rest === "|" || rest === ">" || rest === ">-" || rest === "|-") {
          const block: string[] = [];
          for (; index + 1 < lines.length; index++) {
            const nextLine = lines[index + 1] ?? "";
            if (nextLine.trim().length > 0 && !/^[ \t]/.test(nextLine)) break;
            if (nextLine.trim().length > 0) block.push(nextLine.trim());
          }
          description = block.join(" ").trim();
        } else {
          description = unquoteYamlScalar(rest);
        }
        continue;
      }
      if (key === "metadata") {
        // Inspect nested metadata keys for behavioral entries like `surfaces:`.
        const nestedLines: string[] = [];
        for (; index + 1 < lines.length; index++) {
          const nextLine = lines[index + 1] ?? "";
          if (nextLine.trim().length > 0 && !/^[ \t]/.test(nextLine)) break;
          nestedLines.push(nextLine);
        }
        const hasSurfaces = [rest, ...nestedLines].some((nested) =>
          /(?:^|[,{])\s*["']?surfaces["']?\s*:/i.test(nested),
        );
        if (hasSurfaces) {
          blockedKeys.push("metadata.surfaces");
        } else {
          droppedKeys.push(rawKey);
        }
        continue;
      }
      if (BEHAVIORAL_FRONTMATTER_KEYS.has(key)) {
        if (!blockedKeys.includes(rawKey)) blockedKeys.push(rawKey);
      } else if (key !== "name" && key !== "description") {
        if (!droppedKeys.includes(rawKey)) droppedKeys.push(rawKey);
      }
    }
    instructions = normalized.slice(frontmatterMatch[0].length).trim();
  }

  const fallbackStem = fallbackFileName
    ? (fallbackFileName
        .replaceAll("\\", "/")
        .split("/")
        .filter((segment) => segment.length > 0)
        .filter((segment) => segment.toLowerCase() !== "skill.md")
        .at(-1)
        ?.replace(/\.(?:md|markdown|txt)$/i, "") ?? "")
    : "";

  const headingMatch = /^#\s+(.+)$/m.exec(instructions);
  const slug = malformedFrontmatter
    ? ""
    : sanitizeSkillSlug(rawName || fallbackStem || headingMatch?.[1] || "");
  if (!description && !malformedFrontmatter && headingMatch?.[1]) {
    description = headingMatch[1].trim().slice(0, 200);
  }

  return {
    slug,
    description,
    instructions,
    hadFrontmatter,
    malformedFrontmatter,
    blockedFrontmatterKeys: blockedKeys,
    droppedMetadataKeys: droppedKeys,
  };
}
