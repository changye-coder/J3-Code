import { scoreEnglishSlashCommandQuery } from "@t3tools/client-runtime/slash-command-presentation";
import { insertRankedSearchResult, normalizeSearchQuery } from "@t3tools/shared/searchRanking";

import type { ComposerCommandItem } from "./ComposerCommandMenu";
import { scoreProviderSkill } from "../../providerSkillSearch";

type SlashSearchItem = Extract<
  ComposerCommandItem,
  { type: "slash-command" | "provider-slash-command" | "custom-command" | "skill" }
>;

/** Provider commands, `/side`, `/btw` and `/clear` work only at the message start. */
export function slashCommandItemsForPromptPosition(
  items: ReadonlyArray<SlashSearchItem>,
  isAtPromptStart: boolean,
): SlashSearchItem[] {
  if (isAtPromptStart) {
    return [...items];
  }
  return items.filter(
    (item) =>
      item.type === "skill" ||
      item.type === "custom-command" ||
      (item.type === "slash-command" &&
        item.command !== "side" &&
        item.command !== "btw" &&
        item.command !== "clear"),
  );
}

function scoreSlashCommandItem(item: SlashSearchItem, query: string): number | null {
  if (item.type === "skill") {
    if (query === "skill") {
      return 0;
    }
    const skillQuery = query.startsWith("skill:") ? query.slice("skill:".length) : query;
    const skillScore = skillQuery
      ? scoreProviderSkill(item.skill, skillQuery, {
          localizedTitle: item.presentation?.title,
          localizedDescription: item.presentation?.description,
          extraTerms: item.presentation?.searchTerms,
        })
      : 0;
    if (skillScore !== null) {
      return skillScore;
    }
    return "skill".startsWith(query) ? Number.MAX_SAFE_INTEGER : null;
  }

  const name =
    item.type === "slash-command"
      ? item.command
      : item.type === "custom-command"
        ? item.command.name
        : item.command.name;

  return scoreEnglishSlashCommandQuery({
    name,
    aliases: item.type === "custom-command" ? undefined : item.aliases,
    query,
  });
}

function slashCommandTieBreaker(item: SlashSearchItem, index: number): string {
  const paddedIndex = String(index).padStart(5, "0");
  if (item.type === "slash-command") {
    return `0\u0000${paddedIndex}\u0000${item.command}`;
  }
  if (item.type === "provider-slash-command" && item.sourceKind === "builtin") {
    return `0\u0000${paddedIndex}\u0000${item.command.name}`;
  }
  if (item.type === "custom-command") {
    const scopeRank = item.sourceKind === "custom-project" ? "1" : "2";
    return `${scopeRank}\u0000${item.command.name}\u0000${item.command.id}`;
  }
  if (item.type === "provider-slash-command") {
    return `3\u0000${paddedIndex}\u0000${item.command.name}\u0000${item.provider}`;
  }
  return `4\u0000${item.skill.name}\u0000${item.provider}`;
}

export function searchSlashCommandItems(
  items: ReadonlyArray<SlashSearchItem>,
  query: string,
): SlashSearchItem[] {
  const normalizedQuery = normalizeSearchQuery(query, { trimLeadingPattern: /^\/+/ });
  if (!normalizedQuery) {
    return [...items];
  }

  const ranked: Array<{
    item: SlashSearchItem;
    score: number;
    tieBreaker: string;
  }> = [];

  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]!;
    const score = scoreSlashCommandItem(item, normalizedQuery);
    if (score === null) {
      continue;
    }

    insertRankedSearchResult(
      ranked,
      {
        item,
        score,
        tieBreaker: slashCommandTieBreaker(item, index),
      },
      Number.POSITIVE_INFINITY,
    );
  }

  return ranked.map((entry) => entry.item);
}
