import { formatProviderSkillDisplayName } from "@t3tools/shared/inlineSkills";
import type { ServerProviderSkill } from "@t3tools/contracts/server";
import {
  dedupeProviderSkillsByName,
  isProviderSkillUserInvocable,
  providerSkillSearchText,
} from "@t3tools/client-runtime/providerSkills";
import {
  insertRankedSearchResult,
  normalizeSearchQuery,
  scoreQueryMatch,
} from "@t3tools/shared/searchRanking";

export interface ProviderSkillSearchContext {
  readonly localizedTitle?: string | undefined;
  readonly localizedDescription?: string | undefined;
  readonly extraTerms?: ReadonlyArray<string> | undefined;
}

export function scoreProviderSkill(
  skill: ServerProviderSkill,
  rawQuery: string,
  context?: ProviderSkillSearchContext,
): number | null {
  const query = providerSkillSearchText(rawQuery);
  const normalizedName = providerSkillSearchText(skill.name);
  const normalizedLabel = providerSkillSearchText(formatProviderSkillDisplayName(skill));
  const normalizedLocalizedTitle = providerSkillSearchText(context?.localizedTitle);
  const normalizedLocalizedDescription = providerSkillSearchText(context?.localizedDescription);
  const normalizedShortDescription = providerSkillSearchText(skill.shortDescription);
  const normalizedDescription = providerSkillSearchText(skill.description);
  const normalizedScope = providerSkillSearchText(skill.scope);

  const extraScores = (context?.extraTerms ?? []).map((term) =>
    scoreQueryMatch({
      value: providerSkillSearchText(term),
      query,
      exactBase: 38,
      prefixBase: 40,
      includesBase: 43,
    }),
  );

  const scores = [
    scoreQueryMatch({
      value: normalizedName,
      query,
      exactBase: 0,
      prefixBase: 2,
      boundaryBase: 4,
      includesBase: 6,
      fuzzyBase: 100,
      boundaryMarkers: ["-", "_", "/", ":"],
    }),
    scoreQueryMatch({
      value: normalizedLocalizedTitle,
      query,
      exactBase: 1,
      prefixBase: 3,
      boundaryBase: 5,
      includesBase: 7,
      fuzzyBase: 108,
    }),
    scoreQueryMatch({
      value: normalizedLabel,
      query,
      exactBase: 1,
      prefixBase: 3,
      boundaryBase: 5,
      includesBase: 7,
      fuzzyBase: 110,
    }),
    scoreQueryMatch({
      value: normalizedLocalizedDescription,
      query,
      exactBase: 18,
      prefixBase: 20,
      boundaryBase: 22,
      includesBase: 24,
    }),
    scoreQueryMatch({
      value: normalizedShortDescription,
      query,
      exactBase: 20,
      prefixBase: 22,
      boundaryBase: 24,
      includesBase: 26,
    }),
    scoreQueryMatch({
      value: normalizedDescription,
      query,
      exactBase: 30,
      prefixBase: 32,
      boundaryBase: 34,
      includesBase: 36,
    }),
    scoreQueryMatch({
      value: normalizedScope,
      query,
      exactBase: 40,
      prefixBase: 42,
      includesBase: 44,
    }),
    ...extraScores,
  ].filter((score): score is number => score !== null);

  if (scores.length === 0) {
    return null;
  }

  return Math.min(...scores);
}

export function searchProviderSkills(
  skills: ReadonlyArray<ServerProviderSkill>,
  query: string,
  limit = Number.POSITIVE_INFINITY,
  options?: {
    readonly getContext?: (skill: ServerProviderSkill) => ProviderSkillSearchContext | undefined;
    readonly isHidden?: (skill: ServerProviderSkill) => boolean;
    readonly hiddenNames?: ReadonlySet<string> | undefined;
  },
): ServerProviderSkill[] {
  const enabledSkills = dedupeProviderSkillsByName(
    skills.filter(
      (skill) =>
        isProviderSkillUserInvocable(skill) &&
        !options?.isHidden?.(skill) &&
        !options?.hiddenNames?.has(skill.name.trim().toLowerCase()),
    ),
  );
  const normalizedQuery = normalizeSearchQuery(query, { trimLeadingPattern: /^\p{Sc}+/u });

  if (!normalizedQuery) {
    return enabledSkills;
  }

  const ranked: Array<{
    item: ServerProviderSkill;
    score: number;
    tieBreaker: string;
  }> = [];

  for (const skill of enabledSkills) {
    const context = options?.getContext?.(skill);
    const score = scoreProviderSkill(skill, normalizedQuery, context);
    if (score === null) {
      continue;
    }

    const tieLabel = (
      context?.localizedTitle?.trim() || formatProviderSkillDisplayName(skill)
    ).toLowerCase();
    insertRankedSearchResult(
      ranked,
      {
        item: skill,
        score,
        tieBreaker: `${tieLabel}\u0000${skill.name}`,
      },
      limit,
    );
  }

  return ranked.map((entry) => entry.item);
}
