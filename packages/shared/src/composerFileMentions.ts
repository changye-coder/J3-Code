import type { ProjectEntry, ProjectEntryKind } from "@t3tools/contracts/project";

import { isWindowsAbsolutePath } from "./path.ts";
import { scoreSubsequenceMatch } from "./searchRanking.ts";

export type ComposerMentionEntryCategory = "doc_or_result" | "source_or_other";

export interface ComposerMentionEntryClassification {
  readonly category: ComposerMentionEntryCategory;
  readonly priorityDir: boolean;
  readonly depth: number;
}

export interface ComposerFileUserSignals {
  readonly pinned?: ReadonlyMap<string, number>;
  readonly recentMentioned?: ReadonlyMap<string, number>;
  readonly recentOpened?: ReadonlyMap<string, number>;
}

export interface ComposerFileQueryScore {
  readonly tier: number;
  readonly score: number;
}

const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const LEADING_QUERY_PREFIX_PATTERN = /^(?:@|\.{1,2}(?=\/|$)|\/)+/;

const EXCLUDED_MENTION_DIR_NAMES = new Set([
  ".git",
  ".hg",
  ".svn",
  "node_modules",
  ".pnpm-store",
  ".yarn",
  ".npm",
  "bower_components",
  "jspm_packages",
  "vendor",
  "pods",
  ".venv",
  "venv",
  "site-packages",
  ".eggs",
  ".t3",
  ".repos",
  ".worktrees",
  "dist",
  "dist-electron",
  "build",
  "out",
  ".output",
  "target",
  "coverage",
  ".nyc_output",
  ".cache",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".astro",
  ".turbo",
  ".vite",
  ".vite-hooks",
  ".parcel-cache",
  ".rollup.cache",
  ".eslintcache",
  ".stylelintcache",
  ".generated",
  "storybook-static",
  ".storybook-static",
  "__pycache__",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  ".tox",
  ".nox",
  ".ipynb_checkpoints",
  ".gradle",
  ".idea",
  ".vs",
  "deriveddata",
  ".build",
  ".swiftpm",
  "cmake-build-debug",
  "cmake-build-release",
  ".dart_tool",
  ".pub-cache",
  ".expo",
  ".angular",
  ".vercel",
  ".netlify",
  ".wrangler",
  ".terraform",
  ".serverless",
  ".nx",
  ".ssh",
  ".gnupg",
  ".aws",
  ".kube",
  ".secrets",
]);

const EXCLUDED_BUILD_ARTIFACT_FILES = new Set([".ds_store", "thumbs.db", "desktop.ini"]);

const SENSITIVE_DIR_NAMES = new Set([".ssh", ".gnupg", ".aws", ".kube", ".secrets"]);

const SAFE_ENV_TEMPLATE_NAMES = new Set([
  ".env.example",
  ".env.sample",
  ".env.template",
  ".env.defaults",
  ".env.schema",
]);

const SENSITIVE_EXTENSIONS = new Set([
  ".pem",
  ".key",
  ".p12",
  ".pfx",
  ".jks",
  ".keystore",
  ".ppk",
  ".kdbx",
  ".pkcs12",
  ".ovpn",
  ".secret",
  ".secrets",
]);

const SENSITIVE_EXACT_BASENAMES = new Set([
  ".npmrc",
  ".pypirc",
  ".netrc",
  ".htpasswd",
  ".pgpass",
  ".my.cnf",
  ".dockercfg",
  "kubeconfig",
  "master.key",
  "credentials",
  "credentials.json",
  "credentials.yaml",
  "credentials.yml",
  "credentials.toml",
  "credentials.yml.enc",
  "secrets.json",
  "secrets.yaml",
  "secrets.yml",
  "secrets.toml",
  "secrets.env",
  ".secrets",
  "auth.json",
  "token.json",
  "tokens.json",
  "apikeys.json",
  "api-keys.json",
  "api_keys.json",
  "id_rsa",
  "id_ed25519",
  "id_ecdsa",
  "id_dsa",
]);

const SENSITIVE_SERVICE_ACCOUNT_PATTERN = /^(?:service[-_]account|firebase-adminsdk).*\.json$/i;
const SENSITIVE_SSH_KEY_PREFIX = /^id_(?:rsa|ed25519|ecdsa|dsa)\./i;

const DOC_OR_RESULT_DIR_NAMES = new Set([
  "plans",
  "plan",
  "docs",
  "doc",
  "notes",
  "note",
  "reports",
  "report",
  "results",
  "result",
  "outputs",
  "output",
  "artifacts",
  "artifact",
  "deliverables",
  "deliverable",
  "exports",
  "export",
  "data",
  "datasets",
  "dataset",
  "materials",
  "material",
  "research",
  "analysis",
  "summaries",
  "summary",
  "logs",
  "log",
  "assets",
  "images",
  "screenshots",
  "media",
  "attachments",
  "drafts",
  "draft",
  "specs",
  "spec",
  "rfcs",
  "rfc",
  "adrs",
  "adr",
  "meetings",
  "meeting",
  "briefs",
  "proposals",
  "inbox",
  "archive",
  "records",
  "spreadsheets",
  "charts",
  "figures",
]);

const DOC_EXTENSIONS = new Set([
  ".md",
  ".mdx",
  ".txt",
  ".rst",
  ".adoc",
  ".org",
  ".rtf",
  ".pdf",
  ".doc",
  ".docx",
  ".ppt",
  ".pptx",
  ".odt",
  ".pages",
  ".tex",
  ".epub",
  ".html",
  ".htm",
]);

const RESULT_DATA_MEDIA_EXTENSIONS = new Set([
  ".csv",
  ".tsv",
  ".json",
  ".jsonl",
  ".ndjson",
  ".xlsx",
  ".xls",
  ".ods",
  ".parquet",
  ".arrow",
  ".feather",
  ".xml",
  ".yaml",
  ".yml",
  ".toml",
  ".log",
  ".diff",
  ".patch",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".svg",
  ".bmp",
  ".tif",
  ".tiff",
  ".avif",
  ".mp4",
  ".mov",
  ".webm",
  ".mp3",
  ".wav",
  ".m4a",
]);

const PROJECT_CONFIG_BASENAMES = new Set([
  "package.json",
  "package-lock.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "yarn.lock",
  "tsconfig.json",
  "jsconfig.json",
  "biome.json",
  "biome.jsonc",
  "oxlint.json",
  ".oxlintrc.json",
  "turbo.json",
  "nx.json",
  "lerna.json",
  "vercel.json",
  "netlify.toml",
  "cargo.toml",
  "cargo.lock",
  "pyproject.toml",
  "poetry.lock",
  "uv.lock",
  "composer.json",
  "composer.lock",
  "deno.json",
  "deno.jsonc",
  "manifest.json",
  "components.json",
  "gt.config.json",
  "knip.json",
  "docker-compose.yml",
  "docker-compose.yaml",
  ".eslintrc.json",
  ".prettierrc.json",
  ".prettierrc.yml",
  ".prettierrc.yaml",
]);

const TSCONFIG_VARIANT_PATTERN = /^tsconfig\.[^/]+\.json$/i;

function splitPathParts(relativePath: string): {
  readonly basename: string;
  readonly stem: string;
  readonly extension: string;
  readonly dirPath: string;
  readonly pathWithoutExt: string;
} {
  const slashIndex = relativePath.lastIndexOf("/");
  const basename = slashIndex >= 0 ? relativePath.slice(slashIndex + 1) : relativePath;
  const dirPath = slashIndex >= 0 ? relativePath.slice(0, slashIndex) : "";
  const dotIndex = basename.lastIndexOf(".");
  if (dotIndex <= 0) {
    return {
      basename,
      stem: basename,
      extension: "",
      dirPath,
      pathWithoutExt: relativePath,
    };
  }
  const stem = basename.slice(0, dotIndex);
  const extension = basename.slice(dotIndex);
  const pathWithoutExt = dirPath ? `${dirPath}/${stem}` : stem;
  return { basename, stem, extension, dirPath, pathWithoutExt };
}

export function normalizeMentionRelativePath(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed || CONTROL_CHAR_PATTERN.test(trimmed)) return null;
  if (trimmed.startsWith("/") || trimmed.startsWith("\\") || isWindowsAbsolutePath(trimmed)) {
    return null;
  }
  let normalized = trimmed.replaceAll("\\", "/");
  while (normalized.startsWith("./")) {
    normalized = normalized.slice(2);
  }
  normalized = normalized.replace(/\/+$/g, "");
  if (!normalized || normalized === "." || normalized === "..") return null;
  const segments = normalized.split("/");
  const cleaned: string[] = [];
  for (const segment of segments) {
    if (!segment || segment === ".") continue;
    if (segment === "..") return null;
    if (segment.toLowerCase() === ".git") return null;
    cleaned.push(segment);
  }
  return cleaned.length > 0 ? cleaned.join("/") : null;
}

export function normalizeWorkspaceRelativePathFromHost(
  inputPath: string,
  workspaceRoot: string,
): string | null {
  const trimmed = inputPath.trim();
  if (!trimmed) return null;
  if (!trimmed.startsWith("/") && !trimmed.startsWith("\\") && !isWindowsAbsolutePath(trimmed)) {
    return normalizeMentionRelativePath(trimmed);
  }
  const normalizedRoot = workspaceRoot.trim().replaceAll("\\", "/").replace(/\/+$/g, "");
  const normalizedTarget = trimmed.replaceAll("\\", "/");
  if (!normalizedRoot) return null;
  const windowsRoot = isWindowsAbsolutePath(normalizedRoot);
  const comparableRoot = windowsRoot ? normalizedRoot.toLowerCase() : normalizedRoot;
  const comparableTarget = windowsRoot ? normalizedTarget.toLowerCase() : normalizedTarget;
  if (!comparableTarget.startsWith(`${comparableRoot}/`)) return null;
  return normalizeMentionRelativePath(normalizedTarget.slice(normalizedRoot.length + 1));
}

export function isExcludedMentionDirectoryName(name: string): boolean {
  const lower = name.toLowerCase();
  if (EXCLUDED_MENTION_DIR_NAMES.has(lower)) return true;
  return lower.startsWith("bazel-") || lower.endsWith(".egg-info");
}

export function isExcludedBuildArtifactFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return EXCLUDED_BUILD_ARTIFACT_FILES.has(lower) || lower.endsWith(".tsbuildinfo");
}

export function isExcludedMentionPath(relativePath: string): boolean {
  const segments = relativePath.split("/");
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index]!;
    if (index < segments.length - 1) {
      if (isExcludedMentionDirectoryName(segment)) return true;
    } else if (
      isExcludedMentionDirectoryName(segment) ||
      isExcludedBuildArtifactFileName(segment)
    ) {
      return true;
    }
  }
  return false;
}

export function isSensitiveMentionPath(relativePath: string): boolean {
  const normalized = relativePath.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
  if (!normalized) return false;
  const segments = normalized.split("/");
  for (const segment of segments) {
    if (SENSITIVE_DIR_NAMES.has(segment.toLowerCase())) return true;
  }
  const basename = segments.at(-1)!.toLowerCase();
  if (basename === ".env" || basename.startsWith(".env.")) {
    return !SAFE_ENV_TEMPLATE_NAMES.has(basename);
  }
  if (SENSITIVE_EXACT_BASENAMES.has(basename)) return true;
  if (SENSITIVE_SERVICE_ACCOUNT_PATTERN.test(basename)) return true;
  if (SENSITIVE_SSH_KEY_PREFIX.test(basename) && !basename.endsWith(".pub")) return true;
  const dotIndex = basename.lastIndexOf(".");
  if (dotIndex > 0) {
    const extension = basename.slice(dotIndex);
    if (SENSITIVE_EXTENSIONS.has(extension)) return true;
  }
  return false;
}

export function isPriorityMentionDirectoryName(name: string): boolean {
  const normalized = name.toLowerCase().replace(/^\.+/, "");
  return normalized.length > 0 && DOC_OR_RESULT_DIR_NAMES.has(normalized);
}

export function classifyComposerMentionEntry(
  relativePath: string,
  kind: ProjectEntryKind,
): ComposerMentionEntryClassification {
  const segments = relativePath.split("/").filter(Boolean);
  const depth = segments.length;
  const dirSegments = kind === "directory" ? segments : segments.slice(0, -1);
  const priorityDir = dirSegments.some(isPriorityMentionDirectoryName);
  if (kind === "directory") {
    return { category: "source_or_other", priorityDir, depth };
  }
  const { basename, extension } = splitPathParts(relativePath.toLowerCase());
  if (DOC_EXTENSIONS.has(extension)) {
    return { category: "doc_or_result", priorityDir, depth };
  }
  if (RESULT_DATA_MEDIA_EXTENSIONS.has(extension)) {
    const isProjectConfig =
      PROJECT_CONFIG_BASENAMES.has(basename) || TSCONFIG_VARIANT_PATTERN.test(basename);
    if (!isProjectConfig || priorityDir) {
      return { category: "doc_or_result", priorityDir, depth };
    }
  }
  return { category: "source_or_other", priorityDir, depth };
}

export function normalizeComposerMentionQuery(rawQuery: string): string {
  const trimmed = rawQuery.trim();
  if (!trimmed) return "";
  return trimmed
    .replaceAll("\\", "/")
    .replace(LEADING_QUERY_PREFIX_PATTERN, "")
    .replace(/\/+$/g, "")
    .toLowerCase();
}

function lengthPenalty(value: string, query: string): number {
  return Math.min(40, Math.max(0, value.length - query.length));
}

function findWordBoundaryIndex(value: string, query: string): number | null {
  let best: number | null = null;
  for (const marker of ["-", "_", ".", " ", "/"]) {
    const idx = value.indexOf(`${marker}${query}`);
    if (idx === -1) continue;
    const matchIndex = idx + marker.length;
    if (best === null || matchIndex < best) best = matchIndex;
  }
  return best;
}

function scoreSegmentAgainstComponent(component: string, segment: string): number | null {
  const stripped = component.replace(/^\.+/, "");
  if (component === segment || stripped === segment) return 0;
  if (component.startsWith(segment) || stripped.startsWith(segment)) {
    return 10 + Math.min(20, component.length - segment.length);
  }
  const boundaryIdx = findWordBoundaryIndex(component, segment);
  if (boundaryIdx !== null) return 25 + Math.min(20, boundaryIdx);
  const containsIdx = component.indexOf(segment);
  if (containsIdx !== -1) return 40 + Math.min(20, containsIdx);
  const fuzzy = scoreSubsequenceMatch(component, segment);
  return fuzzy !== null ? 70 + Math.min(40, fuzzy) : null;
}

function matchPathSegmentsInOrder(
  dirComponents: ReadonlyArray<string>,
  queryDirSegments: ReadonlyArray<string>,
): number | null {
  if (queryDirSegments.length === 0) return 0;
  if (dirComponents.length < queryDirSegments.length) return null;
  let componentIndex = 0;
  let totalPenalty = 0;
  for (const querySegment of queryDirSegments) {
    let matched = false;
    while (componentIndex < dirComponents.length) {
      const score = scoreSegmentAgainstComponent(dirComponents[componentIndex]!, querySegment);
      componentIndex += 1;
      if (score !== null) {
        totalPenalty += score;
        matched = true;
        break;
      }
      totalPenalty += 4;
    }
    if (!matched) return null;
  }
  return totalPenalty;
}

function matchOrderedSubstrings(value: string, tokens: ReadonlyArray<string>): number | null {
  let cursor = 0;
  let gapTotal = 0;
  for (const token of tokens) {
    const found = value.indexOf(token, cursor);
    if (found === -1) return null;
    if (cursor > 0) gapTotal += Math.min(30, found - cursor);
    cursor = found + token.length;
  }
  return gapTotal;
}

function scoreMultiSegmentPath(
  normalizedPath: string,
  basename: string,
  stem: string,
  dirPath: string,
  segments: ReadonlyArray<string>,
): ComposerFileQueryScore | null {
  if (segments.length < 2) return null;
  const dirComponents = dirPath ? dirPath.split("/") : [];
  const lastSegment = segments.at(-1)!;
  const dirQuerySegments = segments.slice(0, -1);

  const dirMatchPenalty = matchPathSegmentsInOrder(dirComponents, dirQuerySegments);
  if (dirMatchPenalty !== null) {
    if (basename === lastSegment || stem === lastSegment) {
      return { tier: 1, score: 135 + Math.min(55, dirMatchPenalty) };
    }
    if (basename.startsWith(lastSegment)) {
      return {
        tier: 1,
        score:
          150 + Math.min(35, dirMatchPenalty) + Math.min(14, basename.length - lastSegment.length),
      };
    }
    const boundaryIdx = findWordBoundaryIndex(basename, lastSegment);
    if (boundaryIdx !== null) {
      return { tier: 2, score: 245 + Math.min(35, dirMatchPenalty + boundaryIdx) };
    }
    const containsIdx = basename.indexOf(lastSegment);
    if (containsIdx !== -1) {
      return { tier: 2, score: 265 + Math.min(30, dirMatchPenalty + containsIdx) };
    }
    const basenameFuzzy = scoreSubsequenceMatch(basename, lastSegment);
    if (basenameFuzzy !== null) {
      return { tier: 4, score: 450 + Math.min(45, dirMatchPenalty + basenameFuzzy) };
    }
  }

  const orderedPenalty = matchOrderedSubstrings(normalizedPath, segments);
  if (orderedPenalty !== null) {
    return { tier: 3, score: 330 + Math.min(50, orderedPenalty) };
  }

  if (segments.every((segment) => normalizedPath.includes(segment))) {
    return { tier: 3, score: 375 + Math.min(20, normalizedPath.length) };
  }

  let cursor = 0;
  let fuzzyTotal = 0;
  for (const segment of segments) {
    const rest = normalizedPath.slice(cursor);
    const sub = scoreSubsequenceMatch(rest, segment);
    if (sub === null) return null;
    fuzzyTotal += sub;
    const endIdx = rest.indexOf(segment.at(-1)!);
    if (endIdx >= 0) cursor += endIdx + 1;
  }
  return { tier: 5, score: 540 + Math.min(55, fuzzyTotal) };
}

function scoreDirectoryOnlyQuery(
  normalizedPath: string,
  basename: string,
  dirPath: string,
  query: string,
  segments: ReadonlyArray<string>,
  queryEndsWithSlash: boolean,
): ComposerFileQueryScore | null {
  const boostTier = queryEndsWithSlash ? 2 : 6;
  const baseOffset = queryEndsWithSlash ? 200 : 600;
  if (normalizedPath === query || basename === query) {
    return { tier: boostTier, score: baseOffset };
  }
  if (basename.startsWith(query)) {
    return { tier: boostTier, score: baseOffset + 15 + lengthPenalty(basename, query) };
  }
  if (normalizedPath.startsWith(query)) {
    return { tier: boostTier, score: baseOffset + 25 + lengthPenalty(normalizedPath, query) };
  }
  const basenameIdx = basename.indexOf(query);
  if (basenameIdx !== -1) {
    return { tier: 6, score: 635 + Math.min(20, basenameIdx) };
  }
  const pathIdx = normalizedPath.indexOf(query);
  if (pathIdx !== -1) {
    return { tier: 6, score: 650 + Math.min(20, pathIdx) };
  }
  if (segments.length >= 2) {
    const dirComponents = dirPath ? [...dirPath.split("/"), basename] : [basename];
    const segMatch = matchPathSegmentsInOrder(dirComponents, segments);
    if (segMatch !== null) {
      return { tier: 6, score: 660 + Math.min(30, segMatch) };
    }
  }
  const fuzzy = scoreSubsequenceMatch(normalizedPath, query);
  return fuzzy !== null ? { tier: 6, score: 675 + Math.min(24, fuzzy) } : null;
}

function scoreTrailingSlashInteriorFile(
  dirPath: string,
  query: string,
): ComposerFileQueryScore | null {
  if (!dirPath) return null;
  if (dirPath === query) return { tier: 1, score: 100 };
  if (dirPath.startsWith(`${query}/`)) {
    const extraDepth = dirPath.slice(query.length + 1).split("/").length;
    return { tier: 1, score: 105 + Math.min(20, extraDepth * 4) };
  }
  if (!query.startsWith(".")) {
    const dotQuery = `.${query}`;
    if (dirPath === dotQuery) return { tier: 1, score: 108 };
    if (dirPath.startsWith(`${dotQuery}/`)) {
      const extraDepth = dirPath.slice(dotQuery.length + 1).split("/").length;
      return { tier: 1, score: 112 + Math.min(20, extraDepth * 4) };
    }
  }
  const dirSegments = dirPath.split("/");
  if (dirSegments.some((segment) => segment === query || segment.replace(/^\.+/, "") === query)) {
    return { tier: 1, score: 130 + Math.min(20, dirSegments.length * 3) };
  }
  return null;
}

export function scoreComposerFileQuery(
  relativePath: string,
  kind: ProjectEntryKind,
  rawQuery: string,
): ComposerFileQueryScore | null {
  const query = normalizeComposerMentionQuery(rawQuery);
  if (!query) return { tier: 0, score: 0 };

  const normalizedPath = relativePath.toLowerCase();
  const { basename, stem, dirPath, pathWithoutExt } = splitPathParts(normalizedPath);
  const queryHasSlash = query.includes("/");
  const queryEndsWithSlash = rawQuery.trim().endsWith("/") || rawQuery.trim().endsWith("\\");
  const segments = query.split(/[/\s]+/).filter(Boolean);

  if (kind === "directory") {
    return scoreDirectoryOnlyQuery(
      normalizedPath,
      basename,
      dirPath,
      query,
      segments,
      queryEndsWithSlash,
    );
  }

  // Trailing slash queries (e.g. `results/` or `.plans/`) prioritize files inside that directory
  // ahead of external filenames like `docs/test-results.md`.
  if (queryEndsWithSlash) {
    const interior = scoreTrailingSlashInteriorFile(dirPath, query);
    if (interior !== null) return interior;
  }

  // Tier 0: Exact relative path > exact filename > exact filename stem > exact path stem.
  if (normalizedPath === query) return { tier: 0, score: 0 };
  if (basename === query) return { tier: 0, score: 10 };
  if (stem === query && stem !== basename) return { tier: 0, score: 20 };
  if (pathWithoutExt === query && pathWithoutExt !== normalizedPath) return { tier: 0, score: 30 };

  // Tier 1: Filename prefix / exact path prefix reaching the filename / multi-segment filename prefix.
  if (!queryHasSlash && !queryEndsWithSlash && basename.startsWith(query)) {
    return { tier: 1, score: 100 + lengthPenalty(basename, query) };
  }
  if (!queryEndsWithSlash && normalizedPath.startsWith(query) && query.length > dirPath.length) {
    return { tier: 1, score: 120 + lengthPenalty(normalizedPath, query) };
  }

  const multiSegmentScore = scoreMultiSegmentPath(
    normalizedPath,
    basename,
    stem,
    dirPath,
    segments,
  );
  if (multiSegmentScore !== null && multiSegmentScore.tier <= 1) {
    return multiSegmentScore;
  }

  // Tier 2: Filename word-boundary / contiguous substring (demoted to Tier 3 for trailing-slash dir queries).
  if (!queryHasSlash) {
    const externalTier = queryEndsWithSlash ? 3 : 2;
    const externalBase = queryEndsWithSlash ? 305 : 200;
    const boundaryIdx = findWordBoundaryIndex(basename, query);
    if (boundaryIdx !== null) {
      return {
        tier: externalTier,
        score:
          externalBase +
          Math.min(20, boundaryIdx * 2) +
          Math.min(20, lengthPenalty(basename, query)),
      };
    }
    const basenameIdx = basename.indexOf(query);
    if (basenameIdx !== -1) {
      return {
        tier: externalTier,
        score:
          externalBase +
          25 +
          Math.min(20, basenameIdx * 2) +
          Math.min(20, lengthPenalty(basename, query)),
      };
    }
  }

  if (multiSegmentScore !== null && multiSegmentScore.tier === 2) {
    return multiSegmentScore;
  }

  // Tier 3: Full-path contiguous substring or multi-segment path match.
  const pathIdx = normalizedPath.indexOf(query);
  if (pathIdx !== -1) {
    return {
      tier: 3,
      score: 300 + Math.min(30, pathIdx) + Math.min(20, lengthPenalty(normalizedPath, query)),
    };
  }

  if (multiSegmentScore !== null && multiSegmentScore.tier === 3) {
    return multiSegmentScore;
  }

  // Single-token separator-delimited multi-keywords like `j3-report` matching `j3-progress-report.md`.
  if (segments.length === 1) {
    const subTokens = query.split(/[-_,:]+/).filter(Boolean);
    if (subTokens.length >= 2) {
      const basenameOrdered = matchOrderedSubstrings(basename, subTokens);
      if (basenameOrdered !== null) {
        return { tier: 3, score: 315 + Math.min(40, basenameOrdered) };
      }
      const pathOrdered = matchOrderedSubstrings(normalizedPath, subTokens);
      if (pathOrdered !== null) {
        return { tier: 3, score: 345 + Math.min(40, pathOrdered) };
      }
    }
  }

  // Tier 4: Fuzzy match on filename.
  if (!queryHasSlash) {
    const basenameFuzzy = scoreSubsequenceMatch(basename, query);
    if (basenameFuzzy !== null) {
      return { tier: 4, score: 400 + Math.min(95, basenameFuzzy) };
    }
  }
  if (multiSegmentScore !== null && multiSegmentScore.tier === 4) {
    return multiSegmentScore;
  }

  // Tier 5: Fuzzy match on full path (including separator-tolerant fallback for `-`/`_` queries).
  const pathFuzzy = scoreSubsequenceMatch(normalizedPath, query);
  if (pathFuzzy !== null) {
    return { tier: 5, score: 500 + Math.min(95, pathFuzzy) };
  }
  if (segments.length === 1) {
    const compact = query.replace(/[-_,:]+/g, "");
    if (compact.length > 0 && compact !== query) {
      const compactFuzzy = scoreSubsequenceMatch(normalizedPath, compact);
      if (compactFuzzy !== null) {
        return { tier: 5, score: 540 + Math.min(55, compactFuzzy) };
      }
    }
  }

  return multiSegmentScore;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function recencyBucket(modifiedAtMs: number | undefined, nowMs: number): number {
  if (modifiedAtMs === undefined || modifiedAtMs <= 0) return 3;
  const ageMs = Math.max(0, nowMs - modifiedAtMs);
  if (ageMs <= DAY_MS) return 0;
  if (ageMs <= 7 * DAY_MS) return 1;
  if (ageMs <= 30 * DAY_MS) return 2;
  return 3;
}

function userSignalRank(
  pathKey: string,
  signals: ComposerFileUserSignals | undefined,
): { readonly bucket: number; readonly timestamp: number } {
  const pinnedAt = signals?.pinned?.get(pathKey);
  if (pinnedAt !== undefined) return { bucket: 0, timestamp: pinnedAt };
  const mentionedAt = signals?.recentMentioned?.get(pathKey);
  if (mentionedAt !== undefined) return { bucket: 1, timestamp: mentionedAt };
  const openedAt = signals?.recentOpened?.get(pathKey);
  if (openedAt !== undefined) return { bucket: 2, timestamp: openedAt };
  return { bucket: 3, timestamp: 0 };
}

function normalizeSignalMap(
  map: ReadonlyMap<string, number>,
  caseInsensitive: boolean,
): ReadonlyMap<string, number> {
  if (!caseInsensitive) return map;
  const lowered = new Map<string, number>();
  for (const [key, value] of map) {
    const k = key.toLowerCase();
    const prev = lowered.get(k);
    if (prev === undefined || value > prev) lowered.set(k, value);
  }
  return lowered;
}

export function rankComposerFileEntries<T extends ProjectEntry>(
  entries: ReadonlyArray<T>,
  options: {
    readonly query: string;
    readonly signals?: ComposerFileUserSignals;
    readonly nowMs: number;
    readonly limit?: number;
    readonly caseInsensitivePaths?: boolean;
  },
): T[] {
  const normalizedQuery = normalizeComposerMentionQuery(options.query);
  const { nowMs } = options;
  const caseInsensitive = options.caseInsensitivePaths === true;
  const pathKeyOf = (path: string) => (caseInsensitive ? path.toLowerCase() : path);
  const normalizedSignals: ComposerFileUserSignals | undefined =
    options.signals === undefined
      ? undefined
      : {
          ...(options.signals.pinned
            ? { pinned: normalizeSignalMap(options.signals.pinned, caseInsensitive) }
            : {}),
          ...(options.signals.recentMentioned
            ? {
                recentMentioned: normalizeSignalMap(
                  options.signals.recentMentioned,
                  caseInsensitive,
                ),
              }
            : {}),
          ...(options.signals.recentOpened
            ? { recentOpened: normalizeSignalMap(options.signals.recentOpened, caseInsensitive) }
            : {}),
        };

  const deduped = new Map<string, T>();
  for (const entry of entries) {
    const normalizedPath = normalizeMentionRelativePath(entry.path);
    if (!normalizedPath || isSensitiveMentionPath(normalizedPath)) continue;
    const dedupeKey = pathKeyOf(normalizedPath);
    const existing = deduped.get(dedupeKey);
    if (!existing) {
      deduped.set(
        dedupeKey,
        normalizedPath === entry.path ? entry : { ...entry, path: normalizedPath },
      );
    } else if (existing.modifiedAtMs === undefined && entry.modifiedAtMs !== undefined) {
      deduped.set(dedupeKey, { ...existing, modifiedAtMs: entry.modifiedAtMs });
    }
  }

  const uniqueEntries = [...deduped.values()];

  if (!normalizedQuery) {
    const decorated = uniqueEntries.map((entry) => {
      const userSignal = userSignalRank(pathKeyOf(entry.path), normalizedSignals);
      const classification = classifyComposerMentionEntry(entry.path, entry.kind);
      const emptyBucket =
        userSignal.bucket < 3
          ? userSignal.bucket
          : entry.kind === "directory"
            ? 5
            : classification.category === "doc_or_result"
              ? 3
              : 4;
      return {
        entry,
        emptyBucket,
        userTimestamp: userSignal.timestamp,
        classification,
        recency: recencyBucket(entry.modifiedAtMs, nowMs),
        modifiedAtMs: entry.modifiedAtMs ?? 0,
      };
    });

    decorated.sort((left, right) => {
      if (left.emptyBucket !== right.emptyBucket) return left.emptyBucket - right.emptyBucket;
      if (left.emptyBucket < 3 && left.userTimestamp !== right.userTimestamp) {
        return right.userTimestamp - left.userTimestamp;
      }
      if (left.emptyBucket === 3) {
        if (left.recency !== right.recency) return left.recency - right.recency;
        if (left.classification.priorityDir !== right.classification.priorityDir) {
          return left.classification.priorityDir ? -1 : 1;
        }
        if (left.modifiedAtMs !== right.modifiedAtMs) return right.modifiedAtMs - left.modifiedAtMs;
      } else {
        if (left.modifiedAtMs !== right.modifiedAtMs) return right.modifiedAtMs - left.modifiedAtMs;
        if (left.classification.priorityDir !== right.classification.priorityDir) {
          return left.classification.priorityDir ? -1 : 1;
        }
      }
      if (left.classification.depth !== right.classification.depth) {
        return left.classification.depth - right.classification.depth;
      }
      return left.entry.path.localeCompare(right.entry.path);
    });

    const ranked = decorated.map((item) => item.entry);
    return options.limit !== undefined ? ranked.slice(0, options.limit) : ranked;
  }

  const scored: Array<{
    readonly entry: T;
    readonly match: ComposerFileQueryScore;
    readonly exactSubTier: number;
    readonly userSignal: { readonly bucket: number; readonly timestamp: number };
    readonly classification: ComposerMentionEntryClassification;
    readonly recency: number;
    readonly modifiedAtMs: number;
  }> = [];

  for (const entry of uniqueEntries) {
    const match = scoreComposerFileQuery(entry.path, entry.kind, options.query);
    if (!match) continue;
    scored.push({
      entry,
      match,
      exactSubTier: match.tier === 0 ? match.score : 0,
      userSignal: userSignalRank(pathKeyOf(entry.path), normalizedSignals),
      classification: classifyComposerMentionEntry(entry.path, entry.kind),
      recency: recencyBucket(entry.modifiedAtMs, nowMs),
      modifiedAtMs: entry.modifiedAtMs ?? 0,
    });
  }

  scored.sort((left, right) => {
    if (left.match.tier !== right.match.tier) return left.match.tier - right.match.tier;
    if (left.match.tier === 0 && left.exactSubTier !== right.exactSubTier) {
      return left.exactSubTier - right.exactSubTier;
    }
    if (left.userSignal.bucket !== right.userSignal.bucket) {
      return left.userSignal.bucket - right.userSignal.bucket;
    }
    if (left.userSignal.bucket < 3 && left.userSignal.timestamp !== right.userSignal.timestamp) {
      return right.userSignal.timestamp - left.userSignal.timestamp;
    }
    const leftDoc = left.classification.category === "doc_or_result";
    const rightDoc = right.classification.category === "doc_or_result";
    if (leftDoc !== rightDoc) return leftDoc ? -1 : 1;
    if (left.classification.priorityDir !== right.classification.priorityDir) {
      return left.classification.priorityDir ? -1 : 1;
    }
    if (left.match.score !== right.match.score) return left.match.score - right.match.score;
    if (left.recency !== right.recency) return left.recency - right.recency;
    if (left.modifiedAtMs !== right.modifiedAtMs) return right.modifiedAtMs - left.modifiedAtMs;
    if (left.classification.depth !== right.classification.depth) {
      return left.classification.depth - right.classification.depth;
    }
    return left.entry.path.localeCompare(right.entry.path);
  });

  const ranked = scored.map((item) => item.entry);
  return options.limit !== undefined ? ranked.slice(0, options.limit) : ranked;
}
