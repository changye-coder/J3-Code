// oxlint-disable effecttsgo/node-builtin-import -- creates symlinks/junctions in isolated temp workspaces for security tests.
import * as NodeFSP from "node:fs/promises";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it, describe, expect } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { symlinksSupported } from "@t3tools/shared/testing/symlinks";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as KnownWorkspaces from "./KnownWorkspaces.ts";
import * as WorkspaceEntries from "./WorkspaceEntries.ts";
import * as WorkspacePaths from "./WorkspacePaths.ts";
import * as WorkspaceSkills from "./WorkspaceSkills.ts";

const UNKNOWN_WORKSPACE_PREFIX = "t3code-unknown-skill-workspace-";
const IS_WINDOWS = HostProcess.Platform.defaultValue() === "win32";
const layerKnownWorkspacesTest = Layer.mock(KnownWorkspaces.KnownWorkspaces)({
  assertContains: (cwd) =>
    cwd.includes(UNKNOWN_WORKSPACE_PREFIX)
      ? Effect.fail(new KnownWorkspaces.UnknownWorkspaceError({ cwd }))
      : Effect.void,
});

const layerTest = Layer.empty.pipe(
  Layer.provideMerge(
    WorkspaceSkills.layer.pipe(
      Layer.provide(layerKnownWorkspacesTest),
      Layer.provide(WorkspaceEntries.layer.pipe(Layer.provide(WorkspacePaths.layer))),
    ),
  ),
  Layer.provideMerge(
    ServerConfig.ServerConfig.layerTest(process.cwd(), {
      prefix: "t3-workspace-skills-state-",
    }),
  ),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const makeTempDir = (prefix = "t3code-workspace-skills-") =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    return yield* fileSystem.makeTempDirectoryScoped({ prefix });
  });

it.layer(layerTest, { excludeTestServices: true })("WorkspaceSkills", (it) => {
  describe("formatWorkspaceSkillMarkdown", () => {
    it("formats quotes and backslashes cleanly without visible escapes for fx and YAML", () => {
      const quoted = WorkspaceSkills.formatWorkspaceSkillMarkdown({
        slug: "quote-test",
        description: 'Review "API" calls: fast',
        instructions: "Run review.",
      });
      expect(quoted).toContain(`description: 'Review "API" calls: fast'\n`);

      const singleQuoted = WorkspaceSkills.formatWorkspaceSkillMarkdown({
        slug: "path-quote-test",
        description: 'Inspect C:\\repo\\docs and "notes"',
        instructions: "Inspect paths.",
      });
      expect(singleQuoted).toContain(`description: 'Inspect C:\\repo\\docs and "notes"'\n`);

      const bareScalar = WorkspaceSkills.formatWorkspaceSkillMarkdown({
        slug: "path-both-quotes",
        description: `Inspect C:\\repo\\docs ('a' and "b") files`,
        instructions: "Inspect paths.",
      });
      expect(bareScalar).toContain(`description: Inspect C:\\repo\\docs ('a' and "b") files\n`);
    });
  });

  describe("createSkill", () => {
    it.effect("creates a valid SKILL.md inside an allowlisted project root", () =>
      Effect.gen(function* () {
        const cwd = yield* makeTempDir();
        const fileSystem = yield* FileSystem.FileSystem;
        const service = yield* WorkspaceSkills.WorkspaceSkills;

        const created = yield* service.createSkill({
          cwd,
          root: ".agents/skills",
          slug: "release-notes",
          description: "Generate release notes: concise & accurate",
          instructions: "# Release Notes\n\nSummarize merged PRs.",
        });

        expect(created.relativePath).toBe(".agents/skills/release-notes/SKILL.md");
        expect(created.slug).toBe("release-notes");
        expect(created.root).toBe(".agents/skills");
        const content = yield* fileSystem.readFileString(created.path);
        expect(content).toContain("name: release-notes\n");
        expect(content).toContain('description: "Generate release notes: concise & accurate"\n');
        expect(content).toContain("# Release Notes\n\nSummarize merged PRs.");
      }),
    );

    it.effect("rejects duplicate and case-insensitive conflicting skills without overwriting", () =>
      Effect.gen(function* () {
        const cwd = yield* makeTempDir();
        const fileSystem = yield* FileSystem.FileSystem;
        const service = yield* WorkspaceSkills.WorkspaceSkills;

        const created = yield* service.createSkill({
          cwd,
          root: ".claude/skills",
          slug: "My-Skill",
          description: "Original description",
          instructions: "Original instructions",
        });

        const sameCaseError = yield* service
          .createSkill({
            cwd,
            root: ".claude/skills",
            slug: "My-Skill",
            description: "Overwrite attempt",
            instructions: "Should not overwrite",
          })
          .pipe(Effect.flip);
        expect(sameCaseError.reason).toBe("conflict");

        const differentCaseError = yield* service
          .createSkill({
            cwd,
            root: ".claude/skills",
            slug: "my-skill",
            description: "Case conflict attempt",
            instructions: "Should not overwrite",
          })
          .pipe(Effect.flip);
        expect(differentCaseError.reason).toBe("conflict");

        const persisted = yield* fileSystem.readFileString(created.path);
        expect(persisted).toContain("Original instructions");
      }),
    );

    it.effect("rejects unknown workspaces and invalid or reserved slugs", () =>
      Effect.gen(function* () {
        const unknownCwd = yield* makeTempDir(UNKNOWN_WORKSPACE_PREFIX);
        const cwd = yield* makeTempDir();
        const service = yield* WorkspaceSkills.WorkspaceSkills;

        const unknownErr = yield* service
          .createSkill({
            cwd: unknownCwd,
            root: ".agents/skills",
            slug: "helper",
            description: "Desc",
            instructions: "Body",
          })
          .pipe(Effect.flip);
        expect(unknownErr.reason).toBe("unknown-workspace");

        for (const badSlug of ["../escape", "CON", "anthropic-skills", "a/b"]) {
          const invalidErr = yield* service
            .createSkill({
              cwd,
              root: ".agents/skills",
              slug: badSlug,
              description: "Desc",
              instructions: "Body",
            })
            .pipe(Effect.flip);
          expect(invalidErr.reason).toBe("invalid-slug");
        }
      }),
    );

    it.effect.skipIf(!symlinksSupported && !IS_WINDOWS)(
      "refuses to create or delete through a symlinked or NTFS-junctioned skills root",
      () =>
        Effect.gen(function* () {
          const cwd = yield* makeTempDir();
          const outside = yield* makeTempDir("t3code-outside-skills-");
          const path = yield* Path.Path;
          const service = yield* WorkspaceSkills.WorkspaceSkills;
          const linkType = IS_WINDOWS ? "junction" : "dir";

          yield* Effect.promise(async () => {
            await NodeFSP.mkdir(path.join(cwd, ".agents"), { recursive: true });
            await NodeFSP.symlink(outside, path.join(cwd, ".agents", "skills"), linkType);
          });

          const createErr = yield* service
            .createSkill({
              cwd,
              root: ".agents/skills",
              slug: "escaped",
              description: "Desc",
              instructions: "Body",
            })
            .pipe(Effect.flip);
          expect(createErr.reason).toBe("symlink");

          // Also verify delete refuses a junctioned folder even if a managed skill previously existed.
          const cwd2 = yield* makeTempDir();
          const created = yield* service.createSkill({
            cwd: cwd2,
            root: ".agents/skills",
            slug: "junction-swap",
            description: "Managed",
            instructions: "Body",
          });
          const skillDir = path.dirname(created.path);
          yield* Effect.promise(async () => {
            await NodeFSP.unlink(created.path);
            await NodeFSP.rmdir(skillDir);
            await NodeFSP.symlink(outside, skillDir, linkType);
          });

          const deleteErr = yield* service
            .deleteSkill({
              cwd: cwd2,
              root: ".agents/skills",
              slug: "junction-swap",
            })
            .pipe(Effect.flip);
          expect(deleteErr.reason).toBe("symlink");
        }),
    );
  });

  describe("deleteSkill", () => {
    it.effect(
      "deletes only server-managed unmodified skills and rejects unmanaged, modified, case-mismatched, or non-empty folders",
      () =>
        Effect.gen(function* () {
          const cwd = yield* makeTempDir();
          const fileSystem = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const service = yield* WorkspaceSkills.WorkspaceSkills;

          // 1. Managed unmodified skill can be deleted cleanly.
          const created = yield* service.createSkill({
            cwd,
            root: ".agents/skills",
            slug: "temp-skill",
            description: "Temporary skill",
            instructions: "Run checks.",
          });
          expect(yield* fileSystem.exists(created.path)).toBe(true);

          const deleted = yield* service.deleteSkill({
            cwd,
            root: ".agents/skills",
            slug: "temp-skill",
          });
          expect(deleted).toEqual({
            relativePath: ".agents/skills/temp-skill/SKILL.md",
            deleted: true,
          });
          expect(yield* fileSystem.exists(path.dirname(created.path))).toBe(false);

          // 2. Pre-existing unmanaged single-file skill must be rejected.
          const unmanagedDir = path.join(cwd, ".agents", "skills", "existing-repo-skill");
          yield* fileSystem.makeDirectory(unmanagedDir, { recursive: true });
          const unmanagedFile = path.join(unmanagedDir, "SKILL.md");
          yield* fileSystem.writeFileString(
            unmanagedFile,
            "---\nname: existing-repo-skill\ndescription: Repo owned\n---\n\nDo not delete.\n",
          );
          const unmanagedErr = yield* service
            .deleteSkill({
              cwd,
              root: ".agents/skills",
              slug: "existing-repo-skill",
            })
            .pipe(Effect.flip);
          expect(unmanagedErr.reason).toBe("unmanaged");
          expect(yield* fileSystem.exists(unmanagedFile)).toBe(true);

          // 3. Externally modified or branch-swapped managed skill must be rejected.
          const modified = yield* service.createSkill({
            cwd,
            root: ".agents/skills",
            slug: "edited-skill",
            description: "Initial",
            instructions: "Initial instructions.",
          });
          yield* fileSystem.writeFileString(
            modified.path,
            "---\nname: edited-skill\ndescription: Edited\n---\n\nUpdated by user.\n",
          );
          const modifiedErr = yield* service
            .deleteSkill({
              cwd,
              root: ".agents/skills",
              slug: "edited-skill",
            })
            .pipe(Effect.flip);
          expect(modifiedErr.reason).toBe("modified");
          expect(yield* fileSystem.exists(modified.path)).toBe(true);

          // 4. Case-mismatched directory or filename must be rejected even on Windows.
          const cased = yield* service.createSkill({
            cwd,
            root: ".agents/skills",
            slug: "Case-Skill",
            description: "Case sensitive",
            instructions: "Check case.",
          });
          const wrongCaseSlugErr = yield* service
            .deleteSkill({
              cwd,
              root: ".agents/skills",
              slug: "case-skill",
            })
            .pipe(Effect.flip);
          expect(wrongCaseSlugErr.reason).toBe("unmanaged");
          // Rename SKILL.md to skill.md via two-step rename to test exact filename matching on Windows.
          const skillDir = path.dirname(cased.path);
          yield* Effect.promise(async () => {
            await NodeFSP.rename(cased.path, path.join(skillDir, "SKILL.tmp.md"));
            await NodeFSP.rename(
              path.join(skillDir, "SKILL.tmp.md"),
              path.join(skillDir, "skill.md"),
            );
          });
          const wrongCaseFileErr = yield* service
            .deleteSkill({
              cwd,
              root: ".agents/skills",
              slug: "Case-Skill",
            })
            .pipe(Effect.flip);
          expect(wrongCaseFileErr.reason).toBe("not-found");

          // 5. Folder containing extra files must be rejected.
          const repoSkill = yield* service.createSkill({
            cwd,
            root: ".agents/skills",
            slug: "repo-skill-with-assets",
            description: "Complex skill",
            instructions: "Keep assets.",
          });
          const extraFile = path.join(path.dirname(repoSkill.path), "helper.sh");
          yield* fileSystem.writeFileString(extraFile, "echo hi\n");

          const refused = yield* service
            .deleteSkill({
              cwd,
              root: ".agents/skills",
              slug: "repo-skill-with-assets",
            })
            .pipe(Effect.flip);
          expect(refused.reason).toBe("not-empty");
          expect(yield* fileSystem.exists(repoSkill.path)).toBe(true);
          expect(yield* fileSystem.exists(extraFile)).toBe(true);
        }),
    );
  });
});
