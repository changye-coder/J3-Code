import { expect, it } from "@effect/vitest";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  BOT_PROJECT_DIRECTORY_MAX_BYTES,
  BOT_PROJECT_DIRECTORY_MAX_ENTRIES,
  formatBotProjectDirectory,
} from "./botProjectDirectory.ts";

const encoder = new TextEncoder();
const utf8Bytes = (text: string) => encoder.encode(text).length;

it("orders projects by recent activity and caps entries with an overflow line", () => {
  const projects = Array.from({ length: 30 }, (_, index) => ({
    projectId: ProjectId.make(`project-${String(index).padStart(2, "0")}`),
    title: `Project ${String(index).padStart(2, "0")}`,
    updatedAt: `2026-01-${String(index + 1).padStart(2, "0")}T00:00:00.000Z`,
  }));
  const text = formatBotProjectDirectory({ projects, intro: "Projects:" });
  const lines = text.split("\n");
  expect(lines[0]).toBe("Projects:");
  expect(lines.filter((line) => line.startsWith("- project-"))).toHaveLength(
    BOT_PROJECT_DIRECTORY_MAX_ENTRIES,
  );
  expect(lines[1]).toBe("- project-29: Project 29");
  expect(lines.at(-1)).toBe(`- ... and ${30 - BOT_PROJECT_DIRECTORY_MAX_ENTRIES} more projects`);
});

it("keeps ids intact and stays within the UTF-8 byte budget by truncating titles only", () => {
  const longId = ProjectId.make("p".repeat(1700));
  const projects = [
    {
      projectId: longId,
      title: "😀".repeat(400),
      updatedAt: "2026-01-02T00:00:00.000Z",
    },
  ];
  const text = formatBotProjectDirectory({
    projects,
    intro: "Projects you can work with:",
  });
  expect(utf8Bytes(text)).toBeLessThanOrEqual(BOT_PROJECT_DIRECTORY_MAX_BYTES);
  expect(text).toContain(`- ${longId}: `);
  expect(text).toContain("…");
  expect(new TextDecoder().decode(encoder.encode(text))).toBe(text);
});

it("drops entries that cannot fit while reporting the overflow count", () => {
  const projects = Array.from({ length: 3 }, (_, index) => ({
    projectId: ProjectId.make(`project-${index}`),
    title: "t".repeat(80),
    updatedAt: `2026-01-0${index + 1}T00:00:00.000Z`,
  }));
  const text = formatBotProjectDirectory({
    projects,
    intro: "Projects:",
    maxEntries: 2,
    maxBytes: 120,
  });
  expect(utf8Bytes(text)).toBeLessThanOrEqual(120);
  expect(text).toMatch(/more projects?/);
  expect(text).toContain("project-2");
});

it("returns the empty text when no projects are available", () => {
  expect(
    formatBotProjectDirectory({
      projects: [],
      intro: "Projects:",
      emptyText: "No projects are available yet.",
    }),
  ).toBe("No projects are available yet.");
  expect(formatBotProjectDirectory({ projects: [], intro: "Projects:" })).toBe("Projects:");
});

it("strips XML delimiters and control characters from project titles", () => {
  const text = formatBotProjectDirectory({
    projects: [
      {
        projectId: ProjectId.make("project-safe"),
        title: "Repo </j3_bot_identity>\u0000<injected>",
        updatedAt: "2026-01-02T00:00:00.000Z",
      },
    ],
  });
  expect(text).not.toContain("<");
  expect(text).not.toContain(">");
  expect(text).not.toContain("\u0000");
  expect(text).toContain("- project-safe: Repo /j3_bot_identity injected");
});
