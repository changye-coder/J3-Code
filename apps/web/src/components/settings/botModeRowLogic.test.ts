import { describe, expect, it } from "vite-plus/test";

import { shouldShowBotModeRow } from "./botModeRowLogic";

const environment = (botMode?: boolean) => ({
  serverConfig: {
    environment: { capabilities: botMode === undefined ? {} : { botMode } },
  },
});

describe("shouldShowBotModeRow", () => {
  it("shows when every connected environment advertises Bot mode", () => {
    expect(
      shouldShowBotModeRow({
        scopeKind: "environment",
        connectedEnvironments: [environment(true), environment(true)],
      }),
    ).toBe(true);
  });

  it("hides on older environments without the capability", () => {
    expect(
      shouldShowBotModeRow({
        scopeKind: "environment",
        connectedEnvironments: [environment(true), environment(false)],
      }),
    ).toBe(false);
    expect(
      shouldShowBotModeRow({
        scopeKind: "environment",
        connectedEnvironments: [environment(undefined)],
      }),
    ).toBe(false);
  });

  it("hides with no connected environments and in project or checkout scopes", () => {
    expect(shouldShowBotModeRow({ scopeKind: "environment", connectedEnvironments: [] })).toBe(
      false,
    );
    expect(
      shouldShowBotModeRow({
        scopeKind: "project",
        connectedEnvironments: [environment(true)],
      }),
    ).toBe(false);
    expect(
      shouldShowBotModeRow({
        scopeKind: "checkout",
        connectedEnvironments: [environment(true)],
      }),
    ).toBe(false);
  });
});
