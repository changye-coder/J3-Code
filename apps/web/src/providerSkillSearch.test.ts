import { describe, expect, it } from "vite-plus/test";

import type { ServerProviderSkill } from "@t3tools/contracts/server";

import { searchProviderSkills } from "./providerSkillSearch";

function makeSkill(input: Partial<ServerProviderSkill> & Pick<ServerProviderSkill, "name">) {
  return {
    path: `/tmp/${input.name}/SKILL.md`,
    enabled: true,
    ...input,
  } satisfies ServerProviderSkill;
}

describe("searchProviderSkills", () => {
  // regression: #12098 unicode currency symbols must work as skill aliases
  it.each(["$"])("searches skills with a %s prefix", (prefix) => {
    const skill = makeSkill({ name: "review" });
    expect(searchProviderSkills([skill], `${prefix}review`)).toEqual([skill]);
  });

  it("uses fuzzy ranking for abbreviated queries", () => {
    const skills = [
      makeSkill({ name: "gh-fix-ci", displayName: "Gh Fix Ci" }),
      makeSkill({ name: "github", displayName: "Github" }),
      makeSkill({ name: "agent-browser", displayName: "Agent Browser" }),
    ];

    expect(searchProviderSkills(skills, "gfc").map((skill) => skill.name)).toEqual(["gh-fix-ci"]);
  });

  it("matches decomposed and composed text alike", () => {
    const korean = makeSkill({ name: "hangul-review", displayName: "한글 리뷰".normalize("NFD") });
    const french = makeSkill({ name: "notes", description: "Résumé du café".normalize("NFD") });
    const composed = makeSkill({ name: "cafe-notes", displayName: "Café notes" });

    expect(searchProviderSkills([korean, french], "한글")).toEqual([korean]);
    expect(searchProviderSkills([korean, french], "café")).toEqual([french]);
    expect(searchProviderSkills([composed], "café".normalize("NFD"))).toEqual([composed]);
  });

  it("matches localized names/descriptions alongside original identifiers and filters hidden or non-invocable skills", () => {
    const computerUse = makeSkill({
      name: "computer-use:computer-use",
      displayName: "Computer Use",
      description: "Control desktop apps",
    });
    const excelLive = makeSkill({
      name: "office:excel-live-control",
      displayName: "Excel Live Control",
    });
    const agentOnly = makeSkill({
      name: "internal-only",
      userInvocable: false,
    });
    const disabled = makeSkill({
      name: "disabled-skill",
      enabled: false,
    });

    const contexts = new Map([
      [
        computerUse.name,
        {
          localizedTitle: "电脑操控",
          localizedDescription: "直接操作桌面应用与界面",
          extraTerms: ["应用技能", "computer-use"],
        },
      ],
      [
        excelLive.name,
        {
          localizedTitle: "Excel 实时控制",
          localizedDescription: "实时查看与更新 Microsoft Excel 工作簿",
          extraTerms: ["应用技能", "office"],
        },
      ],
    ]);

    expect(
      searchProviderSkills([computerUse, excelLive, agentOnly, disabled], "电脑操控", 10, {
        getContext: (skill) => contexts.get(skill.name),
      }).map((skill) => skill.name),
    ).toEqual(["computer-use:computer-use"]);

    expect(
      searchProviderSkills([computerUse, excelLive, agentOnly, disabled], "computer-use", 10, {
        getContext: (skill) => contexts.get(skill.name),
      }).map((skill) => skill.name),
    ).toEqual(["computer-use:computer-use"]);

    expect(
      searchProviderSkills([computerUse, excelLive, agentOnly, disabled], "", 10, {
        getContext: (skill) => contexts.get(skill.name),
        hiddenNames: new Set(["computer-use:computer-use"]),
      }).map((skill) => skill.name),
    ).toEqual(["office:excel-live-control"]);
  });
});
