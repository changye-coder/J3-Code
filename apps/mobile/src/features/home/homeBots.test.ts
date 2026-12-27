import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadShellFixture } from "../../test-fixtures";
import {
  deriveHomeBotEntries,
  homeBotEntriesSpanMultipleEnvironments,
  homeBotEnvironmentIds,
  regularHomeThreads,
} from "./homeBots";

const envId = EnvironmentId.make("environment-test");
const projectId = ProjectId.make("project-test");

describe("regularHomeThreads", () => {
  it("excludes Bot Home Chat threads from regular project lists", () => {
    const regular = makeThreadShellFixture({
      environmentId: envId,
      id: ThreadId.make("regular"),
      projectId,
      title: "Main work",
    });
    const home = makeThreadShellFixture({
      environmentId: envId,
      id: ThreadId.make("home"),
      projectId,
      title: "Hero",
      botId: "hero",
      botHomeChat: true,
    });

    expect(regularHomeThreads([regular, home]).map((thread) => thread.id)).toEqual([regular.id]);
  });
});

describe("homeBotEnvironmentIds", () => {
  const configs = new Map([
    [
      envId,
      {
        settings: { botModeEnabled: true },
      } as never,
    ],
    [
      EnvironmentId.make("disabled-env"),
      {
        settings: { botModeEnabled: false },
      } as never,
    ],
  ]);

  it("returns connected environments with Labs Bot mode enabled", () => {
    expect(
      homeBotEnvironmentIds(
        [
          { environmentId: envId, connectionState: "connected" },
          { environmentId: EnvironmentId.make("disabled-env"), connectionState: "connected" },
          { environmentId: EnvironmentId.make("offline-env"), connectionState: "connecting" },
        ],
        configs,
        null,
      ),
    ).toEqual([envId]);
  });

  it("honors the selected environment filter", () => {
    expect(
      homeBotEnvironmentIds(
        [{ environmentId: envId, connectionState: "connected" }],
        configs,
        EnvironmentId.make("other-env"),
      ),
    ).toEqual([]);
    expect(
      homeBotEnvironmentIds(
        [{ environmentId: envId, connectionState: "connected" }],
        configs,
        envId,
      ),
    ).toEqual([envId]);
  });
});

describe("homeBotEntriesSpanMultipleEnvironments", () => {
  it("shows environment labels only when entries span environments", () => {
    expect(homeBotEntriesSpanMultipleEnvironments([{ environmentId: envId }])).toBe(false);
    expect(
      homeBotEntriesSpanMultipleEnvironments([{ environmentId: envId }, { environmentId: envId }]),
    ).toBe(false);
    expect(
      homeBotEntriesSpanMultipleEnvironments([
        { environmentId: envId },
        { environmentId: EnvironmentId.make("environment-other") },
      ]),
    ).toBe(true);
  });
});

describe("deriveHomeBotEntries", () => {
  it("sorts formal Bots consistently across multiple environments", () => {
    const envA = EnvironmentId.make("env-a");
    const envB = EnvironmentId.make("env-b");
    const makeConfig = (bots: Record<string, unknown>) =>
      ({
        settings: {
          botModeEnabled: true,
          collaboration: { bots },
          providerInstances: {},
        },
        providers: [],
      }) as never;
    const entries = deriveHomeBotEntries({
      environmentIds: [envA, envB],
      serverConfigs: new Map([
        [
          envA,
          makeConfig({
            zoe: {
              id: "zoe",
              name: "Zoe",
              role: "Reviewer",
              roleKind: "reviewer",
              enabled: true,
              favorited: false,
              memoryMode: "persistent",
              modelBinding: "auto",
              modelSelection: null,
              avatar: { mode: "auto" },
              mountedSkills: [],
              updatedAt: "2026-01-01T00:00:00Z",
            },
          }),
        ],
        [
          envB,
          makeConfig({
            ada: {
              id: "ada",
              name: "Ada",
              role: "Architect",
              roleKind: "architect",
              enabled: true,
              favorited: true,
              memoryMode: "persistent",
              modelBinding: "auto",
              modelSelection: null,
              avatar: { mode: "auto" },
              mountedSkills: [],
              updatedAt: "2026-01-01T00:00:00Z",
            },
          }),
        ],
      ]),
      threadShells: [],
      projects: [],
    });
    expect(entries.map((entry) => `${entry.environmentId}:${entry.item.botId}`)).toEqual([
      "env-b:ada",
      "env-a:zoe",
    ]);
  });
});
