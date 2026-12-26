import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import {
  clearSkillLocalizedOverrideInState,
  composerSkillTargetKey,
  EMPTY_COMPOSER_SKILLS_STATE,
  isCreatedWorkspaceSkillInScope,
  isSkillHiddenForTarget,
  recordCreatedWorkspaceSkillInState,
  removeCreatedWorkspaceSkillInState,
  restoreHiddenTargetsInState,
  sanitizeComposerSkillsState,
  selectSkillLocalizedOverride,
  setSkillHiddenInState,
  setSkillLocalizedOverrideInState,
  type ComposerSkillTargetIdentity,
} from "./composerSkills.ts";

const ENV_LOCAL = EnvironmentId.make("env-local");
const ENV_REMOTE = EnvironmentId.make("env-remote");
const CODEX = ProviderDriverKind.make("codex");
const CLAUDE = ProviderDriverKind.make("claudeAgent");

describe("composerSkills state", () => {
  it("isolates hidden skills by environment, provider, source kind, project cwd, and Windows path casing", () => {
    const appPdf: ComposerSkillTargetIdentity = {
      environmentId: ENV_LOCAL,
      providerDriver: CODEX,
      cwd: "E:\\AI\\ProjectA",
      skill: {
        name: "pdf",
        path: "C:\\Users\\me\\.codex\\plugins\\cache\\openai-primary-runtime\\pdf\\1.0\\skills\\pdf\\SKILL.md",
        scope: "user",
      },
    };
    const projectAPdf: ComposerSkillTargetIdentity = {
      environmentId: ENV_LOCAL,
      providerDriver: CODEX,
      cwd: "E:\\AI\\ProjectA",
      skill: {
        name: "pdf",
        path: "E:\\AI\\ProjectA\\.agents\\skills\\pdf\\SKILL.md",
        scope: "project",
      },
    };
    const projectAPdfDifferentCase: ComposerSkillTargetIdentity = {
      environmentId: ENV_LOCAL,
      providerDriver: CODEX,
      cwd: "e:/ai/projecta/",
      skill: {
        name: "PDF",
        path: "e:/ai/projecta/.agents/skills/pdf/SKILL.md",
        scope: "project",
      },
    };
    const projectBPdf: ComposerSkillTargetIdentity = {
      environmentId: ENV_LOCAL,
      providerDriver: CODEX,
      cwd: "E:\\AI\\ProjectB",
      skill: {
        name: "pdf",
        path: "E:\\AI\\ProjectB\\.agents\\skills\\pdf\\SKILL.md",
        scope: "project",
      },
    };
    const remoteAppPdf: ComposerSkillTargetIdentity = {
      ...appPdf,
      environmentId: ENV_REMOTE,
    };
    const claudeAppPdf: ComposerSkillTargetIdentity = {
      ...appPdf,
      providerDriver: CLAUDE,
    };

    let state = setSkillHiddenInState(EMPTY_COMPOSER_SKILLS_STATE, projectAPdf, true);
    expect(isSkillHiddenForTarget(state, projectAPdf)).toBe(true);
    expect(isSkillHiddenForTarget(state, projectAPdfDifferentCase)).toBe(true);
    expect(isSkillHiddenForTarget(state, projectBPdf)).toBe(false);
    expect(isSkillHiddenForTarget(state, appPdf)).toBe(false);
    expect(isSkillHiddenForTarget(state, remoteAppPdf)).toBe(false);
    expect(isSkillHiddenForTarget(state, claudeAppPdf)).toBe(false);

    // Hide appPdf too, then restore only projectAPdf
    state = setSkillHiddenInState(state, appPdf, true);
    state = restoreHiddenTargetsInState(
      state,
      { environmentId: ENV_LOCAL, providerDriver: CODEX },
      [composerSkillTargetKey(projectAPdf)],
    );
    expect(isSkillHiddenForTarget(state, projectAPdf)).toBe(false);
    expect(isSkillHiddenForTarget(state, appPdf)).toBe(true);

    // Restore all in scope
    state = restoreHiddenTargetsInState(state, { environmentId: ENV_LOCAL, providerDriver: CODEX });
    expect(isSkillHiddenForTarget(state, appPdf)).toBe(false);
  });

  it("isolates per-locale custom display overrides across same-named skills in different projects/sources", () => {
    const projectADeploy: ComposerSkillTargetIdentity = {
      environmentId: ENV_LOCAL,
      providerDriver: CODEX,
      cwd: "E:\\AI\\ProjectA",
      skill: {
        name: "deploy",
        path: "E:\\AI\\ProjectA\\.agents\\skills\\deploy\\SKILL.md",
        scope: "project",
      },
    };
    const projectBDeploy: ComposerSkillTargetIdentity = {
      environmentId: ENV_LOCAL,
      providerDriver: CODEX,
      cwd: "E:\\AI\\ProjectB",
      skill: {
        name: "deploy",
        path: "E:\\AI\\ProjectB\\.agents\\skills\\deploy\\SKILL.md",
        scope: "project",
      },
    };

    let state = setSkillLocalizedOverrideInState(EMPTY_COMPOSER_SKILLS_STATE, {
      target: projectADeploy,
      locale: "zh",
      title: "A 项目部署",
      description: "部署 A 项目",
      nowMs: 100,
    });
    expect(selectSkillLocalizedOverride(state, projectADeploy, "zh")).toEqual({
      title: "A 项目部署",
      description: "部署 A 项目",
      updatedAtMs: 100,
    });
    expect(selectSkillLocalizedOverride(state, projectBDeploy, "zh")).toBeNull();
    expect(selectSkillLocalizedOverride(state, projectADeploy, "en")).toBeNull();

    state = clearSkillLocalizedOverrideInState(state, projectADeploy, "zh");
    expect(selectSkillLocalizedOverride(state, projectADeploy, "zh")).toBeNull();
  });

  it("tracks created workspace skills per environment and cwd with exact relativePath matching", () => {
    const wsA = { environmentId: ENV_LOCAL, cwd: "E:\\AI\\ProjectA" };
    const wsACase = { environmentId: ENV_LOCAL, cwd: "e:/ai/projecta" };
    const wsB = { environmentId: ENV_REMOTE, cwd: "E:\\AI\\ProjectA" };
    let state = recordCreatedWorkspaceSkillInState(EMPTY_COMPOSER_SKILLS_STATE, wsA, {
      root: ".agents/skills",
      slug: "my-skill",
      relativePath: ".agents/skills/my-skill/SKILL.md",
      createdAtMs: 500,
    });
    expect(isCreatedWorkspaceSkillInScope(state, wsACase, ".agents/skills/my-skill/SKILL.md")).toBe(
      true,
    );
    expect(isCreatedWorkspaceSkillInScope(state, wsA, ".agents/skills/MY-SKILL/SKILL.md")).toBe(
      false,
    );
    expect(isCreatedWorkspaceSkillInScope(state, wsB, ".agents/skills/my-skill/SKILL.md")).toBe(
      false,
    );

    state = removeCreatedWorkspaceSkillInState(state, wsA, ".agents/skills/my-skill/SKILL.md");
    expect(isCreatedWorkspaceSkillInScope(state, wsA, ".agents/skills/my-skill/SKILL.md")).toBe(
      false,
    );
  });

  it("sanitizes untrusted persisted payloads safely", () => {
    const sanitized = sanitizeComposerSkillsState({
      hiddenByScope: {
        '["env-local","codex"]': ["target-1", "target-1", 123, "  "],
      },
      localizedOverrides: {
        '["env-local","codex","workspace","/repo","my-skill","/repo/.agents/skills/my-skill/SKILL.md"]':
          {
            ZH: { title: "我的技能", description: "测试简介", updatedAtMs: 42 },
            empty: { title: "   " },
          },
      },
      createdByWorkspace: {
        '["env-local","/repo"]': [
          { root: ".agents/skills", slug: "good-skill", createdAtMs: 1 },
          { root: "../escape", slug: "bad", createdAtMs: 2 },
          { root: ".agents/skills", slug: "../escape", createdAtMs: 3 },
        ],
      },
    });
    expect(sanitized.hiddenByScope['["env-local","codex"]']).toEqual(["target-1"]);
    expect(
      sanitized.localizedOverrides[
        '["env-local","codex","workspace","/repo","my-skill","/repo/.agents/skills/my-skill/SKILL.md"]'
      ]?.zh?.title,
    ).toBe("我的技能");
    expect(sanitized.createdByWorkspace['["env-local","/repo"]']).toEqual([
      {
        root: ".agents/skills",
        slug: "good-skill",
        relativePath: ".agents/skills/good-skill/SKILL.md",
        createdAtMs: 1,
      },
    ]);
  });
});
