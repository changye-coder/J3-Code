import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadShellFixture } from "../../test-fixtures";
import {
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
