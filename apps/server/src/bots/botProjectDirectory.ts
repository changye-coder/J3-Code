import type { ProjectId } from "@t3tools/contracts/baseSchemas";

export const BOT_PROJECT_DIRECTORY_MAX_ENTRIES = 25;
export const BOT_PROJECT_DIRECTORY_MAX_BYTES = 2_048;
const BOT_PROJECT_TITLE_MAX_CHARS = 80;

export interface BotProjectDirectoryProject {
  readonly projectId: ProjectId;
  readonly title: string;
  readonly updatedAt: string;
}

const encoder = new TextEncoder();
const utf8Bytes = (text: string): number => encoder.encode(text).length;

function truncateUtf8(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  if (utf8Bytes(text) <= maxBytes) return text;
  let used = 0;
  let result = "";
  for (const character of text) {
    const size = utf8Bytes(character);
    if (used + size > maxBytes) break;
    result += character;
    used += size;
  }
  return result;
}

function truncateTitleToBytes(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  if (utf8Bytes(text) <= maxBytes) return text;
  const ellipsis = "…";
  const ellipsisBytes = utf8Bytes(ellipsis);
  if (maxBytes <= ellipsisBytes) return truncateUtf8(text, maxBytes);
  return `${truncateUtf8(text, maxBytes - ellipsisBytes)}${ellipsis}`;
}

function sanitizeTitle(title: string): string {
  return Array.from(
    title
      .replace(/[<>]/g, " ")
      .replace(/\p{Cc}/gu, " ")
      .replace(/\s+/g, " ")
      .trim(),
  )
    .slice(0, BOT_PROJECT_TITLE_MAX_CHARS)
    .join("");
}

function compareProjects(
  left: BotProjectDirectoryProject,
  right: BotProjectDirectoryProject,
): number {
  const leftTime = Date.parse(left.updatedAt);
  const rightTime = Date.parse(right.updatedAt);
  const leftMs = Number.isFinite(leftTime) ? leftTime : 0;
  const rightMs = Number.isFinite(rightTime) ? rightTime : 0;
  if (leftMs !== rightMs) return rightMs - leftMs;
  if (left.title !== right.title) return left.title < right.title ? -1 : 1;
  return left.projectId < right.projectId ? -1 : left.projectId > right.projectId ? 1 : 0;
}

/**
 * Formats project entries under one strict UTF-8 byte budget. Project ids are never shortened;
 * only titles are truncated, so every displayed id stays usable.
 */
export function formatBotProjectDirectory(input: {
  readonly projects: ReadonlyArray<BotProjectDirectoryProject>;
  readonly intro?: string;
  readonly outro?: string;
  readonly emptyText?: string;
  readonly maxEntries?: number;
  readonly maxBytes?: number;
}): string {
  const maxEntries = input.maxEntries ?? BOT_PROJECT_DIRECTORY_MAX_ENTRIES;
  const maxBytes = input.maxBytes ?? BOT_PROJECT_DIRECTORY_MAX_BYTES;
  const intro = input.intro ?? "";
  const outro = input.outro ?? "";
  const sorted = [...input.projects].sort(compareProjects);
  const overflowLine = (count: number) =>
    `- ... and ${count} more project${count === 1 ? "" : "s"}`;
  const build = (lines: ReadonlyArray<string>, overflowCount: number): string =>
    [intro, ...lines, ...(overflowCount > 0 ? [overflowLine(overflowCount)] : []), outro]
      .filter((part) => part.length > 0)
      .join("\n");

  if (sorted.length === 0) {
    return truncateUtf8(input.emptyText ?? (intro.length > 0 ? intro : build([], 0)), maxBytes);
  }

  const lines: Array<string> = [];
  for (let index = 0; index < sorted.length && lines.length < maxEntries; index += 1) {
    const project = sorted[index]!;
    const title = sanitizeTitle(project.title);
    const prefix = `- ${project.projectId}:`;
    const overflowAfter = sorted.length - (lines.length + 1);
    const lineWithTitle = (candidate: string) =>
      candidate.length > 0 ? `${prefix} ${candidate}` : prefix;
    const fits = (line: string) => utf8Bytes(build([...lines, line], overflowAfter)) <= maxBytes;

    if (fits(lineWithTitle(title))) {
      lines.push(lineWithTitle(title));
      continue;
    }
    if (!fits(prefix)) break;
    const fixedBytes = utf8Bytes(build([...lines, prefix], overflowAfter));
    const titleBytes = maxBytes - fixedBytes - (title.length > 0 ? 1 : 0);
    const shortened = title.length > 0 ? truncateTitleToBytes(title, titleBytes) : "";
    const shortenedLine = lineWithTitle(shortened);
    if (!fits(shortenedLine)) break;
    lines.push(shortenedLine);
  }

  let text = build(lines, sorted.length - lines.length);
  while (utf8Bytes(text) > maxBytes && lines.length > 0) {
    lines.pop();
    text = build(lines, sorted.length - lines.length);
  }
  return utf8Bytes(text) <= maxBytes ? text : truncateUtf8(text, maxBytes);
}
