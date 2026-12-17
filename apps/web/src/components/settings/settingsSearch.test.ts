import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId } from "@t3tools/contracts";
import { mFallback, type Msg } from "gt-react";

import {
  filterAvailableSettingsSearchItems,
  getBotModeSearchAvailability,
  getSettingsSearchTargetScope,
  isSettingsSearchScopeAvailable,
  searchSettings,
  settingsNavGroups,
  SETTINGS_NAV_LABELS,
  SETTINGS_SECTION_LABELS,
  type SettingsSearchItem,
} from "./settingsSearch";

const ITEMS: ReadonlyArray<SettingsSearchItem> = [
  {
    id: "word-wrap",
    title: "Word wrap",
    to: "/settings/general",
    searchTerms: ["long lines in code previews"],
  },
  {
    id: "network-access",
    title: "Network access",
    to: "/settings/access",
    searchTerms: ["remote pairing backend"],
  },
  {
    id: "providers",
    title: "Providers",
    to: "/settings/providers",
    searchTerms: ["claude codex agents"],
  },
  {
    id: "provider-updates",
    title: "Update checks",
    to: "/settings/general",
  },
  {
    id: "automatic-updates",
    title: "Automatic updates",
    to: "/settings/general",
  },
];

describe("searchSettings", () => {
  it("matches titles, sections, and remembered setting details", () => {
    expect(searchSettings("word", ITEMS).map((item) => item.id)).toEqual(["word-wrap"]);
    expect(searchSettings("network", ITEMS).map((item) => item.id)).toEqual(["network-access"]);
    expect(searchSettings("sharing", ITEMS).map((item) => item.id)).toEqual(["network-access"]);
    expect(searchSettings("claude", ITEMS).map((item) => item.id)).toEqual(["providers"]);
    expect(searchSettings("long lines", ITEMS).map((item) => item.id)).toEqual(["word-wrap"]);
    const spanish = (message: string | Msg) =>
      message === "Word wrap" ? "Ajuste de línea" : mFallback(message);
    expect(searchSettings("ajuste", ITEMS, spanish).map((item) => item.id)).toEqual(["word-wrap"]);
    const sourceControlItems: ReadonlyArray<SettingsSearchItem> = [
      { id: "commit-style", title: "Commit style", to: "/settings/source-control" },
    ];
    for (const [section, nav] of [
      ["Versionshantering och ärenden", "Versioner och ärenden"],
      ["Page title", "Navigation: localized suffix"],
    ] as const) {
      const translate = (message: string | Msg) =>
        message === SETTINGS_NAV_LABELS["/settings/source-control"]
          ? nav
          : message === SETTINGS_SECTION_LABELS["/settings/source-control"]
            ? section
            : mFallback(message);
      for (const query of [section, nav]) {
        expect(
          searchSettings(query, sourceControlItems, translate).map((item) => item.id),
          query,
        ).toEqual(["commit-style"]);
      }
    }
    expect(searchSettings("default planner")[0]).toMatchObject({
      id: "collaboration-default-planner",
      to: "/settings/collaboration",
    });
    expect(searchSettings("default worker")[0]).toMatchObject({
      id: "collaboration-default-worker",
      to: "/settings/collaboration",
    });
    expect(searchSettings("default confirmation policy")[0]).toMatchObject({
      id: "collaboration-confirmation-policy",
      to: "/settings/collaboration",
    });
    for (const query of ["fallback", "fallback agent", "fallback model"]) {
      expect(searchSettings(query)[0]).toMatchObject({
        id: "fallback-model",
        to: "/settings/threads",
        scope: "environment-defaults",
      });
    }
  });

  it("shows the Tools page in nav and search only when an environment has the Labs MCP gateway on", () => {
    for (const enabled of [false, true]) {
      const navPaths = settingsNavGroups(false, enabled).flatMap((group) => group.paths);
      const searchPaths = searchSettings(
        "mcp",
        filterAvailableSettingsSearchItems({
          hasCloudPublicConfig: false,
          hasEnvironment: true,
          hasProviderSettingsEnvironment: true,
          canManageLocalBackend: false,
          isWslSettingsRowVisible: false,
          hasThreadAutoSettlement: false,
          hasMcpGatewayEnvironment: enabled,
        }),
      ).map((item) => item.to);
      expect(navPaths.includes("/settings/tools")).toBe(enabled);
      expect(searchPaths.includes("/settings/tools")).toBe(enabled);
    }
  });

  it("finds settings by the section heading they sit under", () => {
    const ids = (query: string) => searchSettings(query).map((item) => item.id);
    expect(ids("creation")).toEqual(
      expect.arrayContaining([
        "storage-worktrees-location",
        "worktree-submodules",
        "start-from-origin",
      ]),
    );
    expect(ids("confirmations")).toEqual(
      expect.arrayContaining(["unpin-confirmation", "terminal-close-confirmation"]),
    );
  });

  it("matches query words across fields and ranks the strongest result first", () => {
    expect(searchSettings("pairing remote", ITEMS).map((item) => item.id)).toEqual([
      "network-access",
    ]);
    expect(
      searchSettings("remote pairing")
        .slice(0, 2)
        .map((item) => item.id),
    ).toEqual(["network-access", "connections-environment"]);
  });

  it("hides settings whose controls are unavailable", () => {
    const available = filterAvailableSettingsSearchItems({
      hasCloudPublicConfig: false,
      hasEnvironment: false,
      hasProviderSettingsEnvironment: false,
      canManageLocalBackend: false,
      isWslSettingsRowVisible: false,
      hasThreadAutoSettlement: false,
    });

    const gatedIds = new Set<string>([
      "follow-change-request-templates",
      "git-fetch-interval",
      "network-access",
      "publish-agent-activity",
      "provider-health-check-interval",
      "source-control-writer-model",
      "review-guide-model",
      "review-guide-instructions",
      "source-control-writing-style",
      "t3-connect",
      "hold-webhooks-while-offline",
      "tailscale-https",
      "wsl-backend",
      "auto-settle-inactive-threads",
      "auto-settle-merged-threads",
      "days-before-auto-settle",
      "linked-environments",
      "agent-feedback",
    ]);
    expect(available.map((item) => item.id).filter((id) => gatedIds.has(id))).toEqual([]);
  });

  it("finds keybinding commands by label, command id, and default key", () => {
    expect(searchSettings("toggle sidebar")[0]?.id).toBe("keybinding-sidebar.toggle");
    expect(searchSettings("sidebar.toggle")[0]?.id).toBe("keybinding-sidebar.toggle");
    expect(searchSettings("mod+b")[0]?.id).toBe("keybinding-sidebar.toggle");
    expect(searchSettings("copy link")[0]).toMatchObject({
      id: "keybinding-thread.copyReference",
      to: "/settings/keybindings",
    });
  });

  it("opens Labs search results under All environments", () => {
    const labsItems = filterAvailableSettingsSearchItems({
      hasCloudPublicConfig: true,
      hasEnvironment: true,
      hasProviderSettingsEnvironment: true,
      canManageLocalBackend: true,
      isWslSettingsRowVisible: true,
      hasThreadAutoSettlement: true,
      hasPrimaryEnvironment: true,
      managedTunnelActive: true,
      hasPeerLinkHost: true,
      hasFastWorktreeCheckoutEnvironment: true,
      hasAgentFeedbackEnvironment: true,
      hasTextGeneratorsEnvironment: true,
      hasSecretProvidersEnvironment: true,
      hasMcpGatewayEnvironment: true,
    }).filter((item) => item.to === "/settings/labs");

    const blockedInAllScope = labsItems
      .filter(
        (item) =>
          !isSettingsSearchScopeAvailable(getSettingsSearchTargetScope(item.id)!.scope, "all"),
      )
      .map((item) => item.id);

    expect(blockedInAllScope).toEqual(["worktree-fast-checkout"]);
    expect(labsItems.map((item) => item.id)).not.toContain("guest-links");
    expect(searchSettings("guest links").map((item) => item.id)).not.toContain("guest-links");
    expect(searchSettings("preview tunnel").map((item) => item.id)).toContain("preview-tunnel");
  });

  it("opens commit and pull request writing targets from project and checkout scopes", () => {
    for (const id of ["source-control-writing-style", "follow-change-request-templates"]) {
      const scope = getSettingsSearchTargetScope(id)!.scope;
      expect(isSettingsSearchScopeAvailable(scope, "project")).toBe(true);
      expect(isSettingsSearchScopeAvailable(scope, "checkout")).toBe(true);
    }
  });
});

describe("bot settings search", () => {
  const availability = {
    hasCloudPublicConfig: true,
    hasEnvironment: true,
    hasProviderSettingsEnvironment: true,
    canManageLocalBackend: true,
    isWslSettingsRowVisible: true,
    hasThreadAutoSettlement: true,
    hasPrimaryEnvironment: true,
    managedTunnelActive: true,
    hasPeerLinkHost: true,
    hasFastWorktreeCheckoutEnvironment: true,
    hasAgentFeedbackEnvironment: true,
    hasTextGeneratorsEnvironment: true,
    hasSecretProvidersEnvironment: true,
    hasMcpGatewayEnvironment: true,
  };

  it("keeps the Labs Bot mode switch searchable on environments with the capability", () => {
    const withoutCapability = filterAvailableSettingsSearchItems({
      ...availability,
      hasBotModeEnvironment: false,
      hasBotModeEnabledEnvironment: false,
    });
    expect(withoutCapability.map((item) => item.id)).not.toContain("bot-mode-beta");
    const withCapability = filterAvailableSettingsSearchItems({
      ...availability,
      hasBotModeEnvironment: true,
      hasBotModeEnabledEnvironment: false,
    });
    expect(withCapability.map((item) => item.id)).toContain("bot-mode-beta");
    expect(withCapability.map((item) => item.id)).not.toContain("collaboration-bots");
    expect(withCapability.map((item) => item.id)).not.toContain("collaboration-project-memory");
  });

  it("gates Bot management and Project shared memory behind Bot mode being on", () => {
    const disabled = filterAvailableSettingsSearchItems({
      ...availability,
      hasBotModeEnvironment: true,
      hasBotModeEnabledEnvironment: false,
    });
    expect(disabled.map((item) => item.id)).not.toContain("collaboration-bots");
    expect(disabled.map((item) => item.id)).not.toContain("collaboration-project-memory");

    const enabled = filterAvailableSettingsSearchItems({
      ...availability,
      hasBotModeEnvironment: true,
      hasBotModeEnabledEnvironment: true,
    });
    expect(enabled.map((item) => item.id)).toContain("collaboration-bots");
    expect(enabled.map((item) => item.id)).toContain("collaboration-project-memory");
    expect(searchSettings("bot management").map((item) => item.id)).toContain("collaboration-bots");
    expect(searchSettings("shared memory").map((item) => item.id)).toContain(
      "collaboration-project-memory",
    );
  });
});

describe("Bot mode settings target availability", () => {
  const environmentId = EnvironmentId.make("bot-env");
  const environment = (
    botMode: boolean,
    botModeEnabled: boolean,
    phase: "connected" | "offline" = "connected",
    id: EnvironmentId = environmentId,
  ) => ({
    environmentId: id,
    connection: { phase },
    serverConfig: {
      environment: { capabilities: { botMode } },
      settings: { botModeEnabled },
    },
  });
  const scope = { kind: "environment" as const, environmentIds: [environmentId] };

  it("exposes Bot mode requirement flags on search targets", () => {
    expect(getSettingsSearchTargetScope("collaboration-bots")).toMatchObject({
      title: "Bots",
      botModeOnly: true,
    });
    expect(getSettingsSearchTargetScope("collaboration-bot-chat-avatar-size")).toMatchObject({
      title: "Chat avatar size",
      botModeOnly: true,
    });
    expect(getSettingsSearchTargetScope("bot-mode-beta")).toMatchObject({
      botModeSupportedOnly: true,
    });
  });

  it("gates Bot management on enabled Bot mode and Labs on capability support", () => {
    expect(
      getBotModeSearchAvailability([environment(true, false)], "supported", scope),
    ).toMatchObject({ eligibleEnvironmentIds: [environmentId], isTargetAvailable: true });
    expect(
      getBotModeSearchAvailability([environment(true, false)], "enabled", scope),
    ).toMatchObject({ eligibleEnvironmentIds: [], isTargetAvailable: false });
    expect(getBotModeSearchAvailability([environment(true, true)], "enabled", scope)).toMatchObject(
      { eligibleEnvironmentIds: [environmentId], isTargetAvailable: true },
    );
    expect(
      getBotModeSearchAvailability([environment(true, true, "offline")], "enabled", scope),
    ).toMatchObject({ eligibleEnvironmentIds: [], isTargetAvailable: false });
  });

  it("hides Labs Bot mode links when any selected environment lacks the capability", () => {
    const secondId = EnvironmentId.make("bot-env-2");
    const mixedScope = {
      kind: "environment" as const,
      environmentIds: [environmentId, secondId],
    };
    const supported = environment(true, false);
    const unsupported = environment(false, false, "connected", secondId);
    expect(
      getBotModeSearchAvailability([supported, unsupported], "supported", mixedScope),
    ).toMatchObject({ isTargetAvailable: false });
    expect(
      getBotModeSearchAvailability(
        [supported, environment(true, false, "connected", secondId)],
        "supported",
        mixedScope,
      ),
    ).toMatchObject({ isTargetAvailable: true });
    expect(
      getBotModeSearchAvailability(
        [environment(true, true), environment(true, false, "connected", secondId)],
        "enabled",
        mixedScope,
      ),
    ).toMatchObject({ isTargetAvailable: false });
  });

  it("includes the chat avatar size setting only while Bot mode is enabled", () => {
    const base = {
      hasCloudPublicConfig: true,
      hasEnvironment: true,
      hasProviderSettingsEnvironment: true,
      canManageLocalBackend: true,
      isWslSettingsRowVisible: true,
      hasThreadAutoSettlement: true,
      hasPrimaryEnvironment: true,
      managedTunnelActive: true,
      hasPeerLinkHost: true,
      hasFastWorktreeCheckoutEnvironment: true,
      hasAgentFeedbackEnvironment: true,
      hasTextGeneratorsEnvironment: true,
      hasSecretProvidersEnvironment: true,
      hasMcpGatewayEnvironment: true,
      hasBotModeEnvironment: true,
    };
    expect(
      filterAvailableSettingsSearchItems({
        ...base,
        hasBotModeEnabledEnvironment: false,
      }).map((item) => item.id),
    ).not.toContain("collaboration-bot-chat-avatar-size");
    expect(
      filterAvailableSettingsSearchItems({
        ...base,
        hasBotModeEnabledEnvironment: true,
      }).map((item) => item.id),
    ).toContain("collaboration-bot-chat-avatar-size");
  });
});
