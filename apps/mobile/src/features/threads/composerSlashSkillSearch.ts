import type { ServerProviderSkill } from "@t3tools/contracts/server";
import { providerSkillSearchText } from "@t3tools/client-runtime/providerSkills";
import { scoreQueryMatch } from "@t3tools/shared/searchRanking";

export interface SlashSkillSearchContext {
  readonly localizedTitle?: string | undefined;
  readonly localizedDescription?: string | undefined;
  readonly extraTerms?: ReadonlyArray<string> | undefined;
}

/** Lower is better; `null` when the skill does not match. */
export function scoreSlashSkillQuery(
  skill: ServerProviderSkill,
  query: string,
  context?: SlashSkillSearchContext,
): number | null {
  if (!skill.enabled) return null;
  const normalizedQuery = providerSkillSearchText(query);
  const skillQuery =
    normalizedQuery === "skill"
      ? ""
      : normalizedQuery.startsWith("skill:")
        ? normalizedQuery.slice("skill:".length)
        : normalizedQuery;
  if (!skillQuery) return 0;
  const extraScores = (context?.extraTerms ?? []).map((term) =>
    scoreQueryMatch({
      value: providerSkillSearchText(term),
      query: skillQuery,
      exactBase: 38,
      prefixBase: 40,
      includesBase: 43,
    }),
  );
  const scores = [
    scoreQueryMatch({
      value: providerSkillSearchText(skill.name),
      query: skillQuery,
      exactBase: 0,
      prefixBase: 2,
      boundaryBase: 4,
      includesBase: 6,
      fuzzyBase: 100,
      boundaryMarkers: ["-", "_", "/", ":"],
    }),
    scoreQueryMatch({
      value: providerSkillSearchText(context?.localizedTitle),
      query: skillQuery,
      exactBase: 1,
      prefixBase: 3,
      boundaryBase: 5,
      includesBase: 7,
    }),
    scoreQueryMatch({
      value: providerSkillSearchText(skill.displayName),
      query: skillQuery,
      exactBase: 1,
      prefixBase: 3,
      boundaryBase: 5,
      includesBase: 7,
      fuzzyBase: 110,
    }),
    scoreQueryMatch({
      value: providerSkillSearchText(context?.localizedDescription),
      query: skillQuery,
      exactBase: 18,
      prefixBase: 20,
      boundaryBase: 22,
      includesBase: 24,
    }),
    scoreQueryMatch({
      value: providerSkillSearchText(skill.shortDescription),
      query: skillQuery,
      exactBase: 20,
      prefixBase: 22,
      boundaryBase: 24,
      includesBase: 26,
    }),
    scoreQueryMatch({
      value: providerSkillSearchText(skill.description),
      query: skillQuery,
      exactBase: 30,
      prefixBase: 32,
      boundaryBase: 34,
      includesBase: 36,
    }),
    ...extraScores,
  ].filter((score): score is number => score !== null);
  return scores.length > 0 ? Math.min(...scores) : null;
}
