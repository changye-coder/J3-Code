import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ServerProviderSkill } from "@t3tools/contracts/server";
import { describe, expect, it } from "vite-plus/test";

import {
  getProviderProjectSkillSupport,
  getSkillSourceCopy,
  inspectProviderSkillOrigin,
  isVirtualSkillPath,
  parseImportedSkillMarkdown,
  resolveProviderSkillPresentation,
  sanitizeSkillSlug,
} from "./skillPresentation.ts";

describe("skillPresentation", () => {
  it("parses real Windows Codex cache plugin paths without misreporting cache as plugin", () => {
    const computerUse: ServerProviderSkill = {
      name: "computer-use:computer-use",
      path: "C:\\Users\\me\\.codex\\plugins\\cache\\openai-bundled\\computer-use\\0.1.0\\skills\\computer-use\\SKILL.md",
      scope: "user",
      enabled: true,
    };
    const computerUsePres = resolveProviderSkillPresentation(computerUse, {
      providerDisplayName: "Codex",
    });
    expect(computerUsePres.title).toBe("Computer Use");
    expect(computerUsePres.source).toBe("catalog");
    expect(computerUsePres.origin.sourceKind).toBe("app");
    expect(computerUsePres.origin.pluginName).toBe("computer-use");
    expect(computerUsePres.origin.bundleName).toBe("openai-bundled");
    expect(computerUsePres.origin.providerName).toBe("Codex");
    expect(computerUsePres.origin.rawName).toBe("computer-use:computer-use");
    expect(computerUsePres.searchTerms).toContain("computer-use:computer-use");
    expect(computerUsePres.searchTerms).toContain("Computer Use");

    const documents: ServerProviderSkill = {
      name: "documents",
      displayName: "Documents",
      path: "C:\\Users\\me\\.codex\\plugins\\cache\\openai-primary-runtime\\documents\\1.2.3\\skills\\documents\\SKILL.md",
      scope: "user",
      enabled: true,
    };
    const docsPres = resolveProviderSkillPresentation(documents);
    expect(docsPres.title).toBe("Documents");
    expect(docsPres.source).toBe("catalog");
    expect(docsPres.origin.sourceKind).toBe("app");
    expect(docsPres.origin.pluginName).toBe("documents");
    expect(docsPres.origin.bundleName).toBe("openai-primary-runtime");
  });

  it("classifies Claude synced anthropic-skills consistently as app skills", () => {
    const syncedPdf: ServerProviderSkill = {
      name: "anthropic-skills:pdf",
      path: "C:\\Users\\me\\.claude\\skills\\synced\\pdf\\SKILL.md",
      scope: "user",
      enabled: true,
    };
    const presentation = resolveProviderSkillPresentation(syncedPdf, {
      providerDisplayName: "Claude Code",
    });
    expect(presentation.source).toBe("catalog");
    expect(presentation.title).toBe("PDF");
    expect(presentation.origin.sourceKind).toBe("app");
    expect(presentation.origin.pluginName).toBe("anthropic-skills");
    expect(presentation.origin.bundleName).toBe("anthropic-skills");
  });

  it("verifies J3 repository skills by metadata and refuses to localize unrelated similarly named skills", () => {
    const j3Skill: ServerProviderSkill = {
      name: "test-t3-app",
      description:
        "Test T3 Code's web and desktop UI through its built-in Browser panel against isolated development state.",
      path: "E:\\AI\\J3Code\\.agents\\skills\\test-t3-app\\SKILL.md",
      scope: "repo",
      enabled: true,
    };
    const j3Pres = resolveProviderSkillPresentation(j3Skill, { cwd: "E:\\AI\\J3Code" });
    expect(j3Pres.title).toBe("Test Web & Desktop App");
    expect(j3Pres.source).toBe("catalog");
    expect(j3Pres.origin.workspaceRelativePath).toBe(".agents/skills/test-t3-app/SKILL.md");
    expect(j3Pres.origin.workspaceSkillTarget).toEqual({
      root: ".agents/skills",
      slug: "test-t3-app",
      relativePath: ".agents/skills/test-t3-app/SKILL.md",
    });

    // Unrelated project skill named `pdf` must NOT inherit official PDF plugin catalog text
    const userPdf: ServerProviderSkill = {
      name: "pdf",
      displayName: "My PDF Invoice Exporter",
      description: "Export internal billing PDFs for Acme Corp.",
      path: "E:\\AI\\OtherRepo\\.agents\\skills\\pdf\\SKILL.md",
      scope: "project",
      enabled: true,
    };
    const userPdfPres = resolveProviderSkillPresentation(userPdf, { cwd: "E:\\AI\\OtherRepo" });
    expect(userPdfPres.source).toBe("original");
    expect(userPdfPres.title).toBe("My PDF Invoice Exporter");
    expect(userPdfPres.description).toBe("Export internal billing PDFs for Acme Corp.");

    // Third-party plugin skill `acme-tools:debug` or `acme-tools:pdf` must NOT match catalog
    const thirdPartyPlugin: ServerProviderSkill = {
      name: "acme-tools:pdf",
      description: "Acme proprietary PDF linter",
      path: "/home/user/.codex/plugins/acme-tools/skills/pdf/SKILL.md",
      scope: "user",
      enabled: true,
    };
    const thirdPartyPres = resolveProviderSkillPresentation(thirdPartyPlugin);
    expect(thirdPartyPres.source).toBe("original");
    expect(thirdPartyPres.description).toBe("Acme proprietary PDF linter");
    expect(thirdPartyPres.origin.pluginName).toBe("acme-tools");
    const samePluginName = resolveProviderSkillPresentation({
      ...thirdPartyPlugin,
      name: "pdf:pdf",
      path: "/home/user/.codex/plugins/cache/acme/pdf/1.0/skills/pdf/SKILL.md",
    });
    expect(samePluginName.source).toBe("original");
    expect(samePluginName.description).toBe(thirdPartyPlugin.description);

    // Unknown MCP virtual skill with displayName=Documents must NOT match official Documents skill
    const mcpDocs: ServerProviderSkill = {
      name: "acme-mcp:docs",
      displayName: "Documents",
      description: "Search Acme internal wiki documents",
      path: "mcp://acme-server/documents",
      enabled: true,
    };
    const mcpPres = resolveProviderSkillPresentation(mcpDocs);
    expect(mcpPres.source).toBe("original");
    expect(mcpPres.title).toBe("Documents");
    expect(mcpPres.description).toBe("Search Acme internal wiki documents");
    expect(mcpPres.origin.isVirtualPath).toBe(true);
    expect(mcpPres.origin.canViewInstructions).toBe(false);

    // Another repo's `launch-video` without T3 Code metadata must NOT inherit J3 repo catalog
    const otherRepoVideo: ServerProviderSkill = {
      name: "launch-video",
      description: "Render promotional marketing videos for Acme Studio.",
      path: "/other-repo/.agents/skills/launch-video/SKILL.md",
      scope: "repo",
      enabled: true,
    };
    const otherRepoPres = resolveProviderSkillPresentation(otherRepoVideo, { cwd: "/other-repo" });
    expect(otherRepoPres.source).toBe("original");
    expect(otherRepoPres.description).toBe("Render promotional marketing videos for Acme Studio.");
  });

  it("supports custom locale overrides while preserving original metadata for search", () => {
    const thirdParty: ServerProviderSkill = {
      name: "acme-deploy",
      displayName: "Acme Deploy",
      description: "Deploy Acme services to staging",
      path: "/repo/.agents/skills/acme-deploy/SKILL.md",
      scope: "project",
      enabled: true,
    };

    const customized = resolveProviderSkillPresentation(thirdParty, {
      cwd: "/repo",
      customOverride: {
        title: "Acme 预发部署",
        description: "将 Acme 服务部署到预发环境",
        updatedAtMs: 1000,
      },
    });
    expect(customized.source).toBe("custom");
    expect(customized.title).toBe("Acme 预发部署");
    expect(customized.description).toBe("将 Acme 服务部署到预发环境");
    expect(customized.hasOriginalDiff).toBe(true);
    expect(customized.searchTerms).toContain("acme-deploy");
    expect(customized.searchTerms).toContain("Acme 预发部署");
  });

  it("detects virtual skill paths and prevents local file opening", () => {
    expect(isVirtualSkillPath("acp://skill/custom:helper")).toBe(true);
    expect(isVirtualSkillPath("pi:skill:my-skill")).toBe(true);
    expect(isVirtualSkillPath("mcp://server/tool")).toBe(true);
    expect(isVirtualSkillPath("E:\\AI\\Repo\\.agents\\skills\\foo\\SKILL.md")).toBe(false);

    const virtualSkill: ServerProviderSkill = {
      name: "custom:helper",
      path: "acp://skill/custom:helper",
      enabled: true,
    };
    const origin = inspectProviderSkillOrigin(virtualSkill, { cwd: "/repo" });
    expect(origin.isVirtualPath).toBe(true);
    expect(origin.canViewInstructions).toBe(false);
    expect(origin.pluginName).toBeNull();
    expect(origin.workspaceRelativePath).toBeNull();
    expect(origin.workspaceSkillTarget).toBeNull();
  });

  it("reports provider project skill directory support accurately", () => {
    expect(getProviderProjectSkillSupport(ProviderDriverKind.make("codex"))).toMatchObject({
      supported: true,
      defaultRoot: ".agents/skills",
    });
    expect(getProviderProjectSkillSupport(ProviderDriverKind.make("claudeAgent"))).toMatchObject({
      supported: true,
      defaultRoot: ".claude/skills",
    });
    expect(getProviderProjectSkillSupport(ProviderDriverKind.make("grok"))).toMatchObject({
      supported: false,
      defaultRoot: null,
    });
    expect(getSkillSourceCopy("repo").skillBadge).toBe("Repo Skill");
    expect(getSkillSourceCopy("system").explanation).toContain("provider");
  });

  it("parses imported SKILL.md and detects behavioral frontmatter restrictions & dropped metadata", () => {
    const clean = parseImportedSkillMarkdown(
      [
        "---",
        "name: Release Notes",
        'description: "Summarize merged PRs for a release"',
        "author: Team",
        "---",
        "",
        "# Release Notes",
        "Check git log and group entries.",
      ].join("\n"),
    );
    expect(clean).toEqual({
      slug: "release-notes",
      description: "Summarize merged PRs for a release",
      instructions: "# Release Notes\nCheck git log and group entries.",
      hadFrontmatter: true,
      malformedFrontmatter: false,
      blockedFrontmatterKeys: [],
      droppedMetadataKeys: ["author"],
    });

    const restricted = parseImportedSkillMarkdown(
      [
        "---",
        "name: guarded-skill",
        "description: Guarded skill",
        "user-invocable: false",
        "disable-model-invocation: true",
        "allowed-tools: Read, Grep",
        "metadata:",
        "  surfaces: [web]",
        "---",
        "Follow strict rules.",
      ].join("\n"),
    );
    expect(restricted.malformedFrontmatter).toBe(false);
    expect(restricted.blockedFrontmatterKeys).toEqual([
      "user-invocable",
      "disable-model-invocation",
      "allowed-tools",
      "metadata.surfaces",
    ]);

    const inline = parseImportedSkillMarkdown(
      '---\n"user-invocable": false\nmetadata: {surfaces: [web]}\n---\nOnly on web',
    );
    expect(inline.blockedFrontmatterKeys).toEqual(["user-invocable", "metadata.surfaces"]);

    const malformed = parseImportedSkillMarkdown("---\nname: broken\ndescription: unclosed");
    expect(malformed.malformedFrontmatter).toBe(true);

    expect(sanitizeSkillSlug("  My Cool Skill!! ")).toBe("my-cool-skill");
    expect(sanitizeSkillSlug("---")).toBe("");
  });
});
