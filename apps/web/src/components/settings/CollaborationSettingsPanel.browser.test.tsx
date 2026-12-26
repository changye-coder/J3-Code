import {
  type BotId,
  type CollaborationBotProfile,
  type CollaborationBots,
} from "@t3tools/contracts/bot";
import {
  type CollaborationModelProfiles,
  DEFAULT_UNIFIED_SETTINGS,
} from "@t3tools/contracts/settings";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { type ManagedPolicySummary } from "@t3tools/contracts/managedPolicy";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { type ServerProvider } from "@t3tools/contracts/server";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../../test/render";
import { CollaborationSettingsPanel } from "./CollaborationSettingsPanel";

const state = vi.hoisted(() => ({
  canWrite: false,
  managedPolicy: undefined as ManagedPolicySummary | undefined,
  settings: null as unknown as typeof DEFAULT_UNIFIED_SETTINGS,
  providersByEnvironment: new Map<EnvironmentId, ReadonlyArray<ServerProvider>>(),
  projects: [] as ReadonlyArray<{
    readonly id: ProjectId;
    readonly environmentId: EnvironmentId;
    readonly title: string;
    readonly workspaceRoot: string;
  }>,
  getProfileContent: vi.fn(),
  getProjectMemory: vi.fn(),
  updateProfileContent: vi.fn(),
  updateProjectMemory: vi.fn(),
  update: vi.fn(),
}));

vi.mock("../../hooks/useSettings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../hooks/useSettings")>()),
  useEnvironmentSettings: () => state.settings,
  useUpdateEnvironmentSettings: () => state.update,
}));

vi.mock("../../state/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/session")>()),
  useEnvironmentScope: () => state.canWrite,
}));

vi.mock("../../state/environments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/environments")>()),
  useEnvironmentProviders: () => state.providersByEnvironment,
}));

vi.mock("../../state/use-atom-command", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../state/use-atom-command")>();
  return {
    ...actual,
    useAtomCommand: (command: { readonly label: string }, options?: never) => {
      const real = actual.useAtomCommand(command as never, options);
      if (command.label === "environment-data:bot:get-profile-content")
        return state.getProfileContent;
      if (command.label === "environment-data:bot:get-project-memory")
        return state.getProjectMemory;
      if (command.label === "environment-data:bot:update-profile-content")
        return state.updateProfileContent;
      if (command.label === "environment-data:bot:update-project-memory")
        return state.updateProjectMemory;
      return real;
    },
  };
});

vi.mock("../../state/entities", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/entities")>()),
  useProjects: () => state.projects,
}));

vi.mock("./SettingsScopeContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./SettingsScopeContext")>()),
  useSettingsScope: () => ({
    environment: {
      environmentId: EnvironmentId.make("test-host"),
      serverConfig: {
        environment: { capabilities: { botMode: true } },
        ...(state.managedPolicy === undefined ? {} : { managedPolicy: state.managedPolicy }),
      },
    },
  }),
}));

const TEST_PROVIDER = {
  instanceId: ProviderInstanceId.make("codex"),
  driver: "codex",
  displayName: "Codex",
  enabled: true,
  installed: true,
  version: null,
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-12-15T00:00:00.000Z",
  models: [
    {
      slug: "gpt-6.3-astra",
      name: "GPT 6.3 Astra",
      isCustom: false,
      capabilities: {
        optionDescriptors: [
          {
            id: "reasoningEffort",
            label: "Reasoning effort",
            type: "select",
            role: "reasoning",
            options: [
              { id: "low", label: "Low" },
              { id: "medium", label: "Medium" },
              { id: "high", label: "High" },
            ],
          },
        ],
      },
    },
    {
      slug: "gpt-6.2-sol",
      name: "GPT 6.2 Sol",
      isCustom: false,
      capabilities: null,
    },
  ],
  slashCommands: [],
  skills: [],
} as unknown as ServerProvider;

const ASTRA_PROFILE = {
  tier: "frontier" as const,
  costTier: "high" as const,
  strengths: ["architecture"],
  avoidFor: ["review"],
  recommendedEffort: { light: "low" },
  note: "Deep work",
  updatedAt: "2026-12-15T00:00:00.000Z",
};

function setup(
  canWrite: boolean,
  options: {
    readonly withProvider?: boolean;
    readonly modelProfiles?: CollaborationModelProfiles;
    readonly botModeEnabled?: boolean;
    readonly bots?: CollaborationBots;
  } = {},
) {
  const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6.2-sol" };
  state.canWrite = canWrite;
  state.managedPolicy = undefined;
  state.settings = {
    ...DEFAULT_UNIFIED_SETTINGS,
    botModeEnabled: options.botModeEnabled === true,
    collaboration: {
      ...DEFAULT_UNIFIED_SETTINGS.collaboration,
      defaultPlanner: modelSelection,
      defaultWorker: { modelSelection, isolation: "shared" },
      ...(options.modelProfiles === undefined ? {} : { modelProfiles: options.modelProfiles }),
      ...(options.bots === undefined ? {} : { bots: options.bots }),
    },
  };
  state.projects = [
    {
      id: ProjectId.make("project-1"),
      environmentId: EnvironmentId.make("test-host"),
      title: "J3 Project",
      workspaceRoot: "E:/work/j3",
    },
  ];
  state.getProfileContent.mockReset();
  state.getProfileContent.mockImplementation(({ input }: { input: { botId: string } }) =>
    Promise.resolve({
      _tag: "Success",
      value: {
        botId: input.botId,
        soul: "Saved SOUL",
        globalMemory: "Saved global memory",
        projectMemory: "Saved project memory",
        soulUpdatedAt: null,
        globalMemoryUpdatedAt: null,
        projectMemoryUpdatedAt: null,
      },
    }),
  );
  state.getProjectMemory.mockReset();
  state.getProjectMemory.mockImplementation(({ input }: { input: { projectId: string } }) =>
    Promise.resolve({
      _tag: "Success",
      value: { projectId: input.projectId, content: "", updatedAt: null },
    }),
  );
  state.updateProfileContent.mockReset();
  state.updateProfileContent.mockImplementation(
    ({
      input,
    }: {
      input: { botId: string; soul?: string; globalMemory?: string; projectMemory?: string };
    }) =>
      Promise.resolve({
        _tag: "Success",
        value: {
          botId: input.botId,
          soul: input.soul ?? "",
          globalMemory: input.globalMemory ?? "",
          projectMemory: input.projectMemory ?? "",
          soulUpdatedAt: null,
          globalMemoryUpdatedAt: null,
          projectMemoryUpdatedAt: null,
        },
      }),
  );
  state.updateProjectMemory.mockReset();
  state.updateProjectMemory.mockImplementation(
    ({ input }: { input: { projectId: string; content: string } }) =>
      Promise.resolve({
        _tag: "Success",
        value: { projectId: input.projectId, content: input.content, updatedAt: null },
      }),
  );
  state.providersByEnvironment = new Map();
  if (options.withProvider) {
    state.providersByEnvironment.set(EnvironmentId.make("test-host"), [TEST_PROVIDER]);
  }
  state.update.mockReset();
  state.update.mockImplementation(
    (
      _patch: unknown,
      options?: { readonly onSaved?: () => void; readonly onFailed?: () => void },
    ) => {
      options?.onSaved?.();
    },
  );
  return modelSelection;
}

it("saves partial collaboration defaults and allows clearing either configured model", async () => {
  const modelSelection = setup(true);
  await using screen = await render(<CollaborationSettingsPanel />);
  await userEvent.click(screen.getByRole("combobox", { name: "Default confirmation policy" }));
  await userEvent.click(page.getByRole("option", { name: "Confirm", exact: true }));
  expect(state.update).toHaveBeenLastCalledWith({
    collaboration: { confirmationPolicy: "confirm" },
  });

  await userEvent.click(screen.getByRole("button", { name: "Advanced" }));
  await userEvent.click(screen.getByRole("combobox", { name: "Dispatch strategy" }));
  await userEvent.click(page.getByRole("option", { name: "Prefer default worker", exact: true }));
  expect(state.update).toHaveBeenLastCalledWith({
    collaboration: { dispatchStrategy: "prefer-default" },
  });

  await userEvent.click(screen.getByRole("combobox", { name: "Quota routing" }));
  await userEvent.click(page.getByRole("option", { name: "Off", exact: true }));
  expect(state.update).toHaveBeenLastCalledWith({
    collaboration: { quotaRouting: "off" },
  });

  await userEvent.click(screen.getByRole("combobox", { name: "Max concurrent workers" }));
  await userEvent.click(page.getByRole("option", { name: "6", exact: true }));
  expect(state.update).toHaveBeenLastCalledWith({
    collaboration: { maxConcurrentWorkers: 6 },
  });

  await userEvent.click(screen.getByRole("combobox", { name: "Default worker isolation" }));
  await userEvent.click(page.getByRole("option", { name: "Worktree" }));
  expect(state.update).toHaveBeenLastCalledWith({
    collaboration: { defaultWorker: { modelSelection, isolation: "worktree" } },
  });

  await userEvent.click(screen.getByRole("button", { name: "Clear worker" }));
  expect(state.update).toHaveBeenLastCalledWith({ collaboration: { defaultWorker: null } });
  await userEvent.click(screen.getByRole("button", { name: "Use current model" }));
  expect(state.update).toHaveBeenLastCalledWith({ collaboration: { defaultPlanner: null } });
});

it("lists configured and catalog profiles, edits one, and resets it", async () => {
  setup(true, {
    withProvider: true,
    modelProfiles: { "gpt-6.3-astra": ASTRA_PROFILE },
  });
  await using screen = await render(<CollaborationSettingsPanel />);

  await expect.element(screen.getByText("GPT 6.3 Astra")).toBeVisible();
  await expect.element(screen.getByText("Deep work")).toBeVisible();
  await expect.element(screen.getByText("GPT 6.2 Sol")).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Configure profile for gpt-6.2-sol" }))
    .toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "Edit profile for gpt-6.3-astra" }));
  const dialog = page.getByRole("dialog");
  await expect.element(dialog.getByText("Edit model profile")).toBeVisible();

  await userEvent.click(dialog.getByRole("combobox", { name: "Capability tier" }));
  await userEvent.click(page.getByRole("option", { name: "Balanced", exact: true }));
  await userEvent.click(dialog.getByRole("combobox", { name: "Cost tier" }));
  await userEvent.click(page.getByRole("option", { name: "Medium", exact: true }));
  await userEvent.fill(dialog.getByRole("textbox", { name: "Note" }), "Updated note");
  await userEvent.click(dialog.getByRole("button", { name: "Advanced" }));
  await userEvent.click(dialog.getByRole("combobox", { name: "Light task effort" }));
  await userEvent.click(page.getByRole("option", { name: "Medium", exact: true }));

  await userEvent.fill(dialog.getByRole("textbox", { name: "New strength" }), "tests");
  await userEvent.click(dialog.getByRole("button", { name: "Add strength" }));
  await userEvent.click(dialog.getByRole("button", { name: "trivial" }));

  await userEvent.click(dialog.getByRole("button", { name: "Save profile" }));
  expect(state.update).toHaveBeenLastCalledWith(
    {
      collaboration: {
        modelProfiles: {
          "gpt-6.3-astra": {
            tier: "balanced",
            costTier: "medium",
            strengths: ["architecture", "tests"],
            avoidFor: ["review", "trivial"],
            recommendedEffort: { light: "medium" },
            note: "Updated note",
            updatedAt: expect.any(String),
          },
        },
      },
    },
    expect.anything(),
  );
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();

  await userEvent.click(screen.getByRole("button", { name: "Reset profile for gpt-6.3-astra" }));
  expect(state.update).toHaveBeenLastCalledWith({
    collaboration: { modelProfiles: { "gpt-6.3-astra": null } },
  });
});

it("configures an unconfigured catalog model as an instance override", async () => {
  setup(true, { withProvider: true });
  await using screen = await render(<CollaborationSettingsPanel />);

  await userEvent.click(screen.getByRole("button", { name: "Configure profile for gpt-6.2-sol" }));
  const dialog = page.getByRole("dialog");
  await expect.element(dialog.getByText("Add model profile")).toBeVisible();
  await userEvent.click(dialog.getByRole("combobox", { name: "Applies to" }));
  await userEvent.click(page.getByRole("option", { name: "Codex", exact: true }));
  await expect.element(dialog.getByText("codex:gpt-6.2-sol")).toBeVisible();
  await userEvent.click(dialog.getByRole("button", { name: "Save profile" }));

  expect(state.update).toHaveBeenLastCalledWith(
    {
      collaboration: {
        modelProfiles: {
          "codex:gpt-6.2-sol": {
            tier: "balanced",
            costTier: "medium",
            strengths: [],
            updatedAt: expect.any(String),
          },
        },
      },
    },
    expect.anything(),
  );
});

it("adds a custom profile key", async () => {
  setup(true, { withProvider: true });
  await using screen = await render(<CollaborationSettingsPanel />);

  await userEvent.click(screen.getByRole("button", { name: "Add model profile" }));
  const dialog = page.getByRole("dialog");
  await userEvent.click(dialog.getByRole("combobox", { name: "Model" }));
  await userEvent.click(page.getByRole("option", { name: "Custom key", exact: true }));
  await userEvent.fill(dialog.getByRole("textbox", { name: "Profile key" }), "my-custom-model");
  await userEvent.click(dialog.getByRole("combobox", { name: "Capability tier" }));
  await userEvent.click(page.getByRole("option", { name: "Fast", exact: true }));
  await userEvent.click(dialog.getByRole("combobox", { name: "Cost tier" }));
  await userEvent.click(page.getByRole("option", { name: "Low", exact: true }));
  await userEvent.click(dialog.getByRole("button", { name: "Advanced" }));
  await userEvent.fill(dialog.getByRole("textbox", { name: "New strength" }), "tests");
  await userEvent.click(dialog.getByRole("button", { name: "Add strength" }));
  await userEvent.click(dialog.getByRole("button", { name: "auto-assignment" }));
  await userEvent.click(dialog.getByRole("button", { name: "Save profile" }));

  expect(state.update).toHaveBeenLastCalledWith(
    {
      collaboration: {
        modelProfiles: {
          "my-custom-model": {
            tier: "fast",
            costTier: "low",
            strengths: ["tests"],
            avoidFor: ["auto-assignment"],
            updatedAt: expect.any(String),
          },
        },
      },
    },
    expect.anything(),
  );
});

it("keeps saved defaults and model profiles read-only without environment write permission", async () => {
  setup(false, {
    withProvider: true,
    modelProfiles: { "gpt-6.3-astra": ASTRA_PROFILE },
  });
  await using screen = await render(<CollaborationSettingsPanel />);
  await expect
    .element(screen.getByRole("combobox", { name: "Default confirmation policy" }))
    .toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: "Advanced" }));
  await expect.element(screen.getByRole("combobox", { name: "Dispatch strategy" })).toBeDisabled();
  await expect.element(screen.getByRole("combobox", { name: "Quota routing" })).toBeDisabled();
  await expect
    .element(screen.getByRole("combobox", { name: "Max concurrent workers" }))
    .toBeDisabled();
  await expect
    .element(screen.getByRole("combobox", { name: "Default worker isolation" }))
    .toBeDisabled();
  await expect
    .element(screen.getByRole("button", { name: "Default planner model" }))
    .toBeDisabled();
  await expect.element(screen.getByRole("button", { name: "Clear worker" })).toBeDisabled();
  await expect.element(screen.getByRole("button", { name: "Add model profile" })).toBeDisabled();
  await expect
    .element(screen.getByRole("button", { name: "Edit profile for gpt-6.3-astra" }))
    .toBeDisabled();
  await expect
    .element(screen.getByRole("button", { name: "Reset profile for gpt-6.3-astra" }))
    .toBeDisabled();
  await expect
    .element(screen.getByRole("button", { name: "Configure profile for gpt-6.2-sol" }))
    .toBeDisabled();
  expect(state.update).not.toHaveBeenCalled();
});

it("migrates a legacy double-colon instance override atomically on save", async () => {
  setup(true, {
    withProvider: true,
    modelProfiles: { "codex::gpt-6.3-astra": ASTRA_PROFILE },
  });
  await using screen = await render(<CollaborationSettingsPanel />);

  await userEvent.click(
    screen.getByRole("button", { name: "Edit profile for codex::gpt-6.3-astra" }),
  );
  const dialog = page.getByRole("dialog");
  await expect
    .element(
      dialog.getByText(
        "This legacy double-colon key will be migrated to the canonical override key when you save:",
      ),
    )
    .toBeVisible();
  await expect.element(dialog.getByText("codex:gpt-6.3-astra")).toBeVisible();

  await userEvent.click(dialog.getByRole("button", { name: "Save profile" }));

  expect(state.update).toHaveBeenCalledTimes(1);
  expect(state.update).toHaveBeenLastCalledWith(
    {
      collaboration: {
        modelProfiles: {
          "codex:gpt-6.3-astra": { ...ASTRA_PROFILE, updatedAt: expect.any(String) },
          "codex::gpt-6.3-astra": null,
        },
      },
    },
    expect.objectContaining({ onSaved: expect.any(Function), onFailed: expect.any(Function) }),
  );
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
});

it("requires confirmation before migrating a legacy key over an existing canonical override", async () => {
  setup(true, {
    withProvider: true,
    modelProfiles: {
      "codex::gpt-6.3-astra": ASTRA_PROFILE,
      "codex:gpt-6.3-astra": {
        ...ASTRA_PROFILE,
        note: "Canonical profile",
        updatedAt: "2026-12-14T00:00:00.000Z",
      },
    },
  });
  await using screen = await render(<CollaborationSettingsPanel />);

  await userEvent.click(
    screen.getByRole("button", { name: "Edit profile for codex::gpt-6.3-astra" }),
  );
  const dialog = page.getByRole("dialog");
  await expect
    .element(
      dialog.getByText(
        "A profile already exists for codex:gpt-6.3-astra. Saving will overwrite it and remove the legacy key.",
      ),
    )
    .toBeVisible();
  const save = dialog.getByRole("button", { name: "Save profile" });
  await expect.element(save).toBeDisabled();

  await userEvent.click(
    dialog.getByRole("checkbox", { name: "Overwrite the existing codex:gpt-6.3-astra profile" }),
  );
  await expect.element(save).toBeEnabled();
  await userEvent.click(save);

  expect(state.update).toHaveBeenCalledTimes(1);
  expect(state.update).toHaveBeenLastCalledWith(
    {
      collaboration: {
        modelProfiles: {
          "codex:gpt-6.3-astra": { ...ASTRA_PROFILE, updatedAt: expect.any(String) },
          "codex::gpt-6.3-astra": null,
        },
      },
    },
    expect.anything(),
  );
});

it("keeps the editor open with the draft intact when saving fails", async () => {
  setup(true, {
    withProvider: true,
    modelProfiles: { "gpt-6.3-astra": ASTRA_PROFILE },
  });
  await using screen = await render(<CollaborationSettingsPanel />);
  state.update.mockImplementation(
    (_patch: unknown, options?: { readonly onFailed?: () => void }) => {
      options?.onFailed?.();
    },
  );

  await userEvent.click(screen.getByRole("button", { name: "Edit profile for gpt-6.3-astra" }));
  const dialog = page.getByRole("dialog");
  await userEvent.fill(dialog.getByRole("textbox", { name: "Note" }), "Draft note");
  await userEvent.click(dialog.getByRole("button", { name: "Save profile" }));

  expect(state.update).toHaveBeenCalledTimes(1);
  await expect.element(dialog.getByText("Edit model profile")).toBeVisible();
  await expect.element(dialog.getByRole("textbox", { name: "Note" })).toHaveValue("Draft note");
  await expect.element(dialog.getByRole("button", { name: "Save profile" })).toBeEnabled();

  state.update.mockImplementation(
    (_patch: unknown, options?: { readonly onSaved?: () => void }) => {
      options?.onSaved?.();
    },
  );
  await userEvent.click(dialog.getByRole("button", { name: "Save profile" }));

  expect(state.update).toHaveBeenCalledTimes(2);
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
});

it("warns when the backing profile changes while the editor is open", async () => {
  const modelProfiles = { "gpt-6.3-astra": ASTRA_PROFILE };
  setup(true, { withProvider: true, modelProfiles });
  await using screen = await render(<CollaborationSettingsPanel />);

  await userEvent.click(screen.getByRole("button", { name: "Edit profile for gpt-6.3-astra" }));
  const dialog = page.getByRole("dialog");
  await userEvent.fill(dialog.getByRole("textbox", { name: "Note" }), "Local draft");

  const refreshed = {
    ...ASTRA_PROFILE,
    note: "Synced note",
    updatedAt: "2026-12-16T00:00:00.000Z",
  };
  state.settings = {
    ...state.settings,
    collaboration: {
      ...state.settings.collaboration,
      modelProfiles: { "gpt-6.3-astra": refreshed },
    },
  };
  await screen.rerender(<CollaborationSettingsPanel />);

  await expect
    .element(
      dialog.getByText(
        "This profile changed elsewhere while you were editing, for example after a model profile sync.",
      ),
    )
    .toBeVisible();
  const save = dialog.getByRole("button", { name: "Save profile" });
  await expect.element(save).toBeDisabled();
  await expect.element(dialog.getByRole("textbox", { name: "Note" })).toHaveValue("Local draft");

  await userEvent.click(dialog.getByRole("button", { name: "Reload latest" }));
  await expect.element(dialog.getByRole("textbox", { name: "Note" })).toHaveValue("Synced note");
  await expect.element(save).toBeEnabled();

  const refreshedAgain = {
    ...ASTRA_PROFILE,
    note: "Synced again",
    updatedAt: "2026-12-17T00:00:00.000Z",
  };
  state.settings = {
    ...state.settings,
    collaboration: {
      ...state.settings.collaboration,
      modelProfiles: { "gpt-6.3-astra": refreshedAgain },
    },
  };
  await screen.rerender(<CollaborationSettingsPanel />);
  await expect.element(save).toBeDisabled();
  await userEvent.click(dialog.getByRole("button", { name: "Overwrite anyway" }));
  await expect.element(save).toBeEnabled();
});

it("disables every editor control when write permission is revoked while the edit dialog is open", async () => {
  setup(true, {
    withProvider: true,
    modelProfiles: { "gpt-6.3-astra": ASTRA_PROFILE },
  });
  await using screen = await render(<CollaborationSettingsPanel />);

  await userEvent.click(screen.getByRole("button", { name: "Edit profile for gpt-6.3-astra" }));
  const dialog = page.getByRole("dialog");
  await expect.element(dialog.getByText("Edit model profile")).toBeVisible();

  state.canWrite = false;
  await screen.rerender(<CollaborationSettingsPanel />);

  await expect.element(dialog.getByRole("combobox", { name: "Capability tier" })).toBeDisabled();
  await expect.element(dialog.getByRole("combobox", { name: "Cost tier" })).toBeDisabled();
  await userEvent.click(dialog.getByRole("button", { name: "Advanced" }));
  await expect.element(dialog.getByRole("combobox", { name: "Light task effort" })).toBeDisabled();
  await expect
    .element(dialog.getByRole("button", { name: "Remove strength architecture" }))
    .toBeDisabled();
  await expect.element(dialog.getByRole("textbox", { name: "New strength" })).toBeDisabled();
  await expect.element(dialog.getByRole("button", { name: "Add strength" })).toBeDisabled();
  await expect.element(dialog.getByRole("button", { name: "review" })).toBeDisabled();
  await expect.element(dialog.getByRole("textbox", { name: "New avoid-for tag" })).toBeDisabled();
  await expect.element(dialog.getByRole("button", { name: "Add tag" })).toBeDisabled();
  await expect.element(dialog.getByRole("textbox", { name: "Note" })).toBeDisabled();
  await expect.element(dialog.getByRole("button", { name: "Save profile" })).toBeDisabled();
  const cancel = dialog.getByRole("button", { name: "Cancel" });
  await expect.element(cancel).toBeEnabled();
  await userEvent.click(cancel);
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
});

it("disables add-dialog controls when write permission is revoked while the dialog is open", async () => {
  setup(true, { withProvider: true });
  await using screen = await render(<CollaborationSettingsPanel />);

  await userEvent.click(screen.getByRole("button", { name: "Add model profile" }));
  const dialog = page.getByRole("dialog");
  await expect.element(dialog.getByText("Add model profile")).toBeVisible();
  await expect.element(dialog.getByRole("combobox", { name: "Applies to" })).toBeEnabled();

  state.canWrite = false;
  await screen.rerender(<CollaborationSettingsPanel />);
  await expect.element(dialog.getByRole("combobox", { name: "Model" })).toBeDisabled();
  await expect.element(dialog.getByRole("combobox", { name: "Applies to" })).toBeDisabled();
  await expect.element(dialog.getByRole("combobox", { name: "Capability tier" })).toBeDisabled();
  await expect.element(dialog.getByRole("button", { name: "Save profile" })).toBeDisabled();
  const cancel = dialog.getByRole("button", { name: "Cancel" });
  await expect.element(cancel).toBeEnabled();
  await userEvent.click(cancel);
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();

  state.canWrite = true;
  await screen.rerender(<CollaborationSettingsPanel />);
  await userEvent.click(screen.getByRole("button", { name: "Add model profile" }));
  const customDialog = page.getByRole("dialog");
  await userEvent.click(customDialog.getByRole("combobox", { name: "Model" }));
  await userEvent.click(page.getByRole("option", { name: "Custom key", exact: true }));
  await expect.element(customDialog.getByRole("textbox", { name: "Profile key" })).toBeEnabled();

  state.canWrite = false;
  await screen.rerender(<CollaborationSettingsPanel />);
  await expect.element(customDialog.getByRole("combobox", { name: "Model" })).toBeDisabled();
  await expect.element(customDialog.getByRole("textbox", { name: "Profile key" })).toBeDisabled();
  await expect.element(customDialog.getByRole("button", { name: "Save profile" })).toBeDisabled();
  await expect.element(customDialog.getByRole("button", { name: "Cancel" })).toBeEnabled();
});

it("locks model profile controls when collaboration.modelProfiles is managed by policy", async () => {
  setup(true, {
    withProvider: true,
    modelProfiles: { "gpt-6.3-astra": ASTRA_PROFILE },
  });
  state.managedPolicy = {
    organization: "Acme Corp",
    lockedSettings: ["collaboration.modelProfiles"],
  };
  await using screen = await render(<CollaborationSettingsPanel />);

  await expect.element(screen.getByText(/Managed by Acme Corp\./)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Add model profile" })).toBeDisabled();
  await expect
    .element(screen.getByRole("button", { name: "Edit profile for gpt-6.3-astra" }))
    .toBeDisabled();
  await expect
    .element(screen.getByRole("button", { name: "Reset profile for gpt-6.3-astra" }))
    .toBeDisabled();
  await expect
    .element(screen.getByRole("button", { name: "Configure profile for gpt-6.2-sol" }))
    .toBeDisabled();
});

it("warns when the canonical key changes externally during a legacy key migration", async () => {
  setup(true, {
    withProvider: true,
    modelProfiles: {
      "codex::gpt-6.3-astra": ASTRA_PROFILE,
      "codex:gpt-6.3-astra": { ...ASTRA_PROFILE, note: "Existing canonical" },
    },
  });
  await using screen = await render(<CollaborationSettingsPanel />);

  await userEvent.click(
    screen.getByRole("button", { name: "Edit profile for codex::gpt-6.3-astra" }),
  );
  const dialog = page.getByRole("dialog");
  await userEvent.click(
    dialog.getByRole("checkbox", { name: /Overwrite the existing codex:gpt-6\.3-astra profile/ }),
  );
  const save = dialog.getByRole("button", { name: "Save profile" });
  await expect.element(save).toBeEnabled();

  state.settings = {
    ...state.settings,
    collaboration: {
      ...state.settings.collaboration,
      modelProfiles: {
        ...state.settings.collaboration.modelProfiles,
        "codex:gpt-6.3-astra": { ...ASTRA_PROFILE, note: "Updated elsewhere" },
      },
    },
  };
  await screen.rerender(<CollaborationSettingsPanel />);

  await expect.element(save).toBeDisabled();
  await expect.element(dialog.getByRole("button", { name: "Overwrite anyway" })).toBeVisible();
});

function makeBot(
  overrides: Partial<CollaborationBotProfile> & { readonly id: string },
): CollaborationBotProfile {
  const { id, ...rest } = overrides;
  return {
    id: id as BotId,
    name: "Bot",
    role: "Helper",
    roleKind: "both",
    enabled: true,
    favorited: false,
    modelBinding: "auto",
    modelSelection: null,
    memoryMode: "persistent",
    avatar: { mode: "model" },
    specialties: [],
    mountedSkills: [],
    updatedAt: "2026-12-16T00:00:00.000Z",
    ...rest,
  } as CollaborationBotProfile;
}

it("shows Bot management only when Bot mode is enabled and edits project shared memory", async () => {
  setup(true, { withProvider: true, botModeEnabled: false });
  await using hidden = await render(<CollaborationSettingsPanel />);
  await expect.element(hidden.getByRole("heading", { name: "Bots" })).not.toBeInTheDocument();
  expect(state.getProjectMemory).not.toHaveBeenCalled();

  setup(true, { withProvider: true, botModeEnabled: true });
  state.getProjectMemory.mockImplementation(({ input }: { input: { projectId: string } }) =>
    Promise.resolve({
      _tag: "Success",
      value: { projectId: input.projectId, content: "Initial shared notes", updatedAt: null },
    }),
  );
  await using screen = await render(<CollaborationSettingsPanel />);
  await expect.element(screen.getByRole("heading", { name: "Bots" })).toBeVisible();
  await expect
    .element(screen.getByRole("heading", { name: "Project shared memory" }))
    .toBeVisible();
  const memory = screen.getByRole("textbox", { name: "Project shared memory" });
  await expect.element(memory).toHaveValue("Initial shared notes");
  expect(state.getProjectMemory).toHaveBeenCalledWith({
    environmentId: EnvironmentId.make("test-host"),
    input: { projectId: ProjectId.make("project-1") },
  });
  await expect.element(screen.getByText("20/6000")).toBeVisible();

  await userEvent.fill(memory, "New project facts");
  await expect.element(screen.getByText("17/6000")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await expect.poll(() => state.updateProjectMemory.mock.calls.length).toBe(1);
  expect(state.updateProjectMemory).toHaveBeenCalledWith({
    environmentId: EnvironmentId.make("test-host"),
    input: {
      projectId: ProjectId.make("project-1"),
      content: "New project facts",
      mode: "replace",
    },
  });

  await userEvent.click(screen.getByRole("button", { name: "Clear" }));
  await expect.poll(() => state.updateProjectMemory.mock.calls.length).toBe(2);
  expect(state.updateProjectMemory).toHaveBeenLastCalledWith({
    environmentId: EnvironmentId.make("test-host"),
    input: { projectId: ProjectId.make("project-1"), content: "", mode: "replace" },
  });
});

it("locks project shared memory and Bots read-only without write permission", async () => {
  setup(false, {
    withProvider: true,
    botModeEnabled: true,
    bots: { "lead-one": makeBot({ id: "lead-one", name: "Lead One", role: "Project lead" }) },
  });
  await using screen = await render(<CollaborationSettingsPanel />);
  await expect
    .element(screen.getByRole("textbox", { name: "Project shared memory" }))
    .toBeDisabled();
  await expect.element(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  await expect.element(screen.getByRole("button", { name: "Clear" })).toBeDisabled();
  await expect.element(screen.getByRole("button", { name: "New Bot" })).toBeDisabled();
  await expect.element(screen.getByRole("button", { name: "Edit Lead One" })).toBeDisabled();
  await expect.element(screen.getByRole("button", { name: "Delete Lead One" })).toBeDisabled();
  await expect.element(screen.getByRole("switch", { name: "Enable Lead One" })).toBeDisabled();
  await expect
    .element(screen.getByText(/You do not have permission to edit shared memory/))
    .toBeVisible();
  expect(state.update).not.toHaveBeenCalled();
  expect(state.updateProjectMemory).not.toHaveBeenCalled();
});

it("creates Bots from templates with shared fixed models and avatar presets", async () => {
  const modelSelection = setup(true, { withProvider: true, botModeEnabled: true });
  await using screen = await render(<CollaborationSettingsPanel />);

  await userEvent.click(screen.getByRole("button", { name: "Create from template" }));
  await userEvent.click(page.getByRole("menuitem", { name: /Engineer/ }));
  const dialog = page.getByRole("dialog");
  await expect.element(dialog.getByText("New Bot")).toBeVisible();
  await expect.element(dialog.getByRole("textbox", { name: "Bot name" })).toHaveValue("Engineer");
  await expect
    .element(dialog.getByRole("textbox", { name: "Bot role" }))
    .toHaveValue("Implementation");
  await userEvent.fill(dialog.getByRole("textbox", { name: "Bot name" }), "Engineer One");
  await userEvent.click(dialog.getByRole("button", { name: "Advanced" }));
  await expect.element(dialog.getByRole("textbox", { name: "Bot ID" })).toHaveValue("engineer-one");
  await userEvent.click(dialog.getByRole("combobox", { name: "Avatar source" }));
  await userEvent.click(page.getByRole("option", { name: "Preset", exact: true }));
  await userEvent.click(dialog.getByRole("button", { name: "Avatar preset deepseek" }));
  await userEvent.fill(
    dialog.getByRole("textbox", { name: "Bot SOUL" }),
    "Focused implementation SOUL",
  );
  await userEvent.click(dialog.getByRole("button", { name: "Save Bot" }));

  await expect.poll(() => state.update.mock.calls.length).toBe(1);
  expect(state.update).toHaveBeenLastCalledWith(
    {
      collaboration: {
        bots: {
          "engineer-one": expect.objectContaining({
            id: "engineer-one",
            name: "Engineer One",
            role: "Implementation",
            roleKind: "worker",
            modelBinding: "fixed",
            modelSelection,
            memoryMode: "persistent",
            avatar: expect.objectContaining({ mode: "preset", presetId: "deepseek" }),
            specialties: ["implementation", "refactoring", "testing"],
          }),
        },
      },
    },
    expect.objectContaining({ onSaved: expect.any(Function), onFailed: expect.any(Function) }),
  );
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  await expect.poll(() => state.updateProfileContent.mock.calls.length).toBe(1);
  expect(state.updateProfileContent).toHaveBeenCalledWith({
    environmentId: EnvironmentId.make("test-host"),
    input: {
      botId: "engineer-one",
      soul: "Focused implementation SOUL",
    },
  });

  // A second Bot can bind the exact same model without conflict.
  await userEvent.click(screen.getByRole("button", { name: "Create from template" }));
  await userEvent.click(page.getByRole("menuitem", { name: /Engineer/ }));
  const secondDialog = page.getByRole("dialog");
  await userEvent.fill(secondDialog.getByRole("textbox", { name: "Bot name" }), "Engineer Two");
  await userEvent.click(secondDialog.getByRole("button", { name: "Save Bot" }));
  await expect.poll(() => state.update.mock.calls.length).toBe(2);
  expect(state.update).toHaveBeenLastCalledWith(
    {
      collaboration: {
        bots: {
          "engineer-two": expect.objectContaining({
            id: "engineer-two",
            modelSelection,
            modelBinding: "fixed",
          }),
        },
      },
    },
    expect.anything(),
  );
});

it("keeps a newly created Bot editable after memory save fails so the draft can be retried", async () => {
  setup(true, { withProvider: true, botModeEnabled: true });
  state.updateProfileContent.mockResolvedValueOnce({ _tag: "Failure" });
  state.update.mockImplementation(
    (
      patch: {
        readonly collaboration?: { readonly bots?: Record<string, CollaborationBotProfile> };
      },
      options?: { readonly onSaved?: () => void },
    ) => {
      const bots = patch.collaboration?.bots;
      if (bots) {
        state.settings = {
          ...state.settings,
          collaboration: {
            ...state.settings.collaboration,
            bots: { ...state.settings.collaboration.bots, ...bots },
          },
        };
      }
      options?.onSaved?.();
    },
  );
  await using screen = await render(<CollaborationSettingsPanel />);

  await userEvent.click(screen.getByRole("button", { name: "New Bot" }));
  const dialog = page.getByRole("dialog");
  await userEvent.fill(dialog.getByRole("textbox", { name: "Bot name" }), "Retry Bot");
  await userEvent.fill(dialog.getByRole("textbox", { name: "Bot role" }), "Helper");
  await userEvent.fill(dialog.getByRole("textbox", { name: "Bot SOUL" }), "Unsaved SOUL");
  await userEvent.click(dialog.getByRole("button", { name: "Save Bot" }));
  await expect.element(dialog.getByText("Bot saved, but SOUL and memory were not")).toBeVisible();
  await screen.rerender(<CollaborationSettingsPanel />);
  await expect.element(dialog.getByText("Edit Bot")).toBeVisible();
  expect(dialog.getByText("A Bot with this ID already exists.").elements()).toHaveLength(0);
  await userEvent.click(dialog.getByRole("button", { name: "Advanced" }));
  await expect.element(dialog.getByRole("textbox", { name: "Bot ID" })).toBeDisabled();
  await expect.element(dialog.getByRole("button", { name: "Save Bot" })).toBeEnabled();

  await userEvent.click(dialog.getByRole("button", { name: "Save Bot" }));
  await expect.poll(() => state.updateProfileContent.mock.calls.length).toBe(2);
  expect(state.updateProfileContent).toHaveBeenLastCalledWith({
    environmentId: EnvironmentId.make("test-host"),
    input: { botId: "retry-bot", soul: "Unsaved SOUL" },
  });
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
});

it("preserves unsaved memory drafts while switching projects and memory mode", async () => {
  setup(true, {
    withProvider: true,
    botModeEnabled: true,
    bots: { "lead-one": makeBot({ id: "lead-one", name: "Lead One" }) },
  });
  state.projects = [
    ...state.projects,
    {
      id: ProjectId.make("project-2"),
      environmentId: EnvironmentId.make("test-host"),
      title: "Second Project",
      workspaceRoot: "E:/work/second",
    },
  ];
  state.getProfileContent.mockImplementation(
    ({ input }: { input: { botId: string; projectId?: string } }) =>
      Promise.resolve({
        _tag: "Success",
        value: {
          botId: input.botId,
          soul: "Saved SOUL",
          globalMemory: "Saved global memory",
          projectMemory:
            input.projectId === ProjectId.make("project-2")
              ? "Second saved memory"
              : "Saved project memory",
          soulUpdatedAt: null,
          globalMemoryUpdatedAt: null,
          projectMemoryUpdatedAt: null,
        },
      }),
  );
  await using screen = await render(<CollaborationSettingsPanel />);
  await userEvent.click(screen.getByRole("button", { name: "Edit Lead One" }));
  const dialog = page.getByRole("dialog");
  await userEvent.click(dialog.getByRole("button", { name: "Advanced" }));
  await expect
    .element(dialog.getByRole("textbox", { name: "Global personal memory" }))
    .toHaveValue("Saved global memory");
  await userEvent.fill(
    dialog.getByRole("textbox", { name: "Global personal memory" }),
    "Unsaved global",
  );
  await userEvent.click(dialog.getByRole("button", { name: "Project", exact: true }));
  await expect
    .element(dialog.getByRole("textbox", { name: "Project personal memory" }))
    .toHaveValue("Saved project memory");
  await userEvent.fill(
    dialog.getByRole("textbox", { name: "Project personal memory" }),
    "Unsaved project one",
  );
  await userEvent.click(dialog.getByRole("combobox", { name: "Personal memory project" }));
  await userEvent.click(page.getByRole("option", { name: "Second Project", exact: true }));
  await expect
    .element(dialog.getByRole("textbox", { name: "Project personal memory" }))
    .toHaveValue("Second saved memory");
  await userEvent.click(dialog.getByRole("combobox", { name: "Personal memory project" }));
  await userEvent.click(page.getByRole("option", { name: "J3 Project", exact: true }));
  await expect
    .element(dialog.getByRole("textbox", { name: "Project personal memory" }))
    .toHaveValue("Unsaved project one");

  await userEvent.click(dialog.getByRole("combobox", { name: "Bot memory mode" }));
  await userEvent.click(page.getByRole("option", { name: "Ephemeral", exact: true }));
  await userEvent.click(dialog.getByRole("combobox", { name: "Bot memory mode" }));
  await userEvent.click(page.getByRole("option", { name: "Persistent", exact: true }));
  await userEvent.click(dialog.getByRole("button", { name: "Global", exact: true }));
  await expect
    .element(dialog.getByRole("textbox", { name: "Global personal memory" }))
    .toHaveValue("Unsaved global");
  await userEvent.click(dialog.getByRole("button", { name: "Project", exact: true }));
  await expect
    .element(dialog.getByRole("textbox", { name: "Project personal memory" }))
    .toHaveValue("Unsaved project one");
});

it("saves every dirty project memory and retains failed projects for retry", async () => {
  setup(true, {
    withProvider: true,
    botModeEnabled: true,
    bots: { "lead-one": makeBot({ id: "lead-one", name: "Lead One" }) },
  });
  state.projects = [
    ...state.projects,
    {
      id: ProjectId.make("project-2"),
      environmentId: EnvironmentId.make("test-host"),
      title: "Second Project",
      workspaceRoot: "E:/work/second",
    },
  ];
  state.getProfileContent.mockImplementation(
    ({ input }: { input: { botId: string; projectId?: string } }) =>
      Promise.resolve({
        _tag: "Success",
        value: {
          botId: input.botId,
          soul: "Saved SOUL",
          globalMemory: "Saved global memory",
          projectMemory:
            input.projectId === ProjectId.make("project-2")
              ? "Second saved memory"
              : "Saved project memory",
          soulUpdatedAt: null,
          globalMemoryUpdatedAt: null,
          projectMemoryUpdatedAt: null,
        },
      }),
  );
  await using screen = await render(<CollaborationSettingsPanel />);
  await userEvent.click(screen.getByRole("button", { name: "Edit Lead One" }));
  const dialog = page.getByRole("dialog");
  await userEvent.click(dialog.getByRole("button", { name: "Advanced" }));
  await userEvent.click(dialog.getByRole("button", { name: "Project", exact: true }));
  const memory = dialog.getByRole("textbox", { name: "Project personal memory" });
  await expect.element(memory).toHaveValue("Saved project memory");
  await userEvent.fill(memory, "Dirty project one");
  await userEvent.click(dialog.getByRole("combobox", { name: "Personal memory project" }));
  await userEvent.click(page.getByRole("option", { name: "Second Project", exact: true }));
  await expect.element(memory).toHaveValue("Second saved memory");
  await userEvent.fill(memory, "Dirty project two");

  state.updateProfileContent
    .mockResolvedValueOnce({
      _tag: "Success",
      value: {
        botId: "lead-one",
        soul: "Saved SOUL",
        globalMemory: "Saved global memory",
        projectMemory: "Dirty project one",
        soulUpdatedAt: null,
        globalMemoryUpdatedAt: null,
        projectMemoryUpdatedAt: null,
      },
    })
    .mockResolvedValueOnce({ _tag: "Failure" });
  await userEvent.click(dialog.getByRole("button", { name: "Save Bot" }));
  await expect.poll(() => state.updateProfileContent.mock.calls.length).toBe(2);
  await expect.element(dialog.getByText("Bot saved, but SOUL and memory were not")).toBeVisible();
  expect(memory).toHaveValue("Dirty project two");
  expect(state.updateProfileContent).toHaveBeenNthCalledWith(1, {
    environmentId: EnvironmentId.make("test-host"),
    input: {
      botId: "lead-one",
      projectId: ProjectId.make("project-1"),
      projectMemory: "Dirty project one",
    },
  });
  expect(state.updateProfileContent).toHaveBeenNthCalledWith(2, {
    environmentId: EnvironmentId.make("test-host"),
    input: {
      botId: "lead-one",
      projectId: ProjectId.make("project-2"),
      projectMemory: "Dirty project two",
    },
  });

  await userEvent.click(dialog.getByRole("button", { name: "Save Bot" }));
  await expect.poll(() => state.updateProfileContent.mock.calls.length).toBe(3);
  expect(state.updateProfileContent).toHaveBeenNthCalledWith(3, {
    environmentId: EnvironmentId.make("test-host"),
    input: {
      botId: "lead-one",
      projectId: ProjectId.make("project-2"),
      projectMemory: "Dirty project two",
    },
  });
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
});

it("saves all dirty project memories when multiple projects were edited", async () => {
  setup(true, {
    withProvider: true,
    botModeEnabled: true,
    bots: { "lead-one": makeBot({ id: "lead-one", name: "Lead One" }) },
  });
  state.projects = [
    ...state.projects,
    {
      id: ProjectId.make("project-2"),
      environmentId: EnvironmentId.make("test-host"),
      title: "Second Project",
      workspaceRoot: "E:/work/second",
    },
  ];
  state.getProfileContent.mockImplementation(
    ({ input }: { input: { botId: string; projectId?: string } }) =>
      Promise.resolve({
        _tag: "Success",
        value: {
          botId: input.botId,
          soul: "Saved SOUL",
          globalMemory: "Saved global memory",
          projectMemory:
            input.projectId === ProjectId.make("project-2")
              ? "Second saved memory"
              : "Saved project memory",
          soulUpdatedAt: null,
          globalMemoryUpdatedAt: null,
          projectMemoryUpdatedAt: null,
        },
      }),
  );
  await using screen = await render(<CollaborationSettingsPanel />);
  await userEvent.click(screen.getByRole("button", { name: "Edit Lead One" }));
  const dialog = page.getByRole("dialog");
  await userEvent.click(dialog.getByRole("button", { name: "Advanced" }));
  await userEvent.click(dialog.getByRole("button", { name: "Project", exact: true }));
  const memory = dialog.getByRole("textbox", { name: "Project personal memory" });
  await expect.element(memory).toHaveValue("Saved project memory");
  await userEvent.fill(memory, "Dirty one");
  await userEvent.click(dialog.getByRole("combobox", { name: "Personal memory project" }));
  await userEvent.click(page.getByRole("option", { name: "Second Project", exact: true }));
  await expect.element(memory).toHaveValue("Second saved memory");
  await userEvent.fill(memory, "Dirty two");

  await userEvent.click(dialog.getByRole("button", { name: "Save Bot" }));
  await expect.poll(() => state.updateProfileContent.mock.calls.length).toBe(2);
  expect(state.updateProfileContent).toHaveBeenCalledWith({
    environmentId: EnvironmentId.make("test-host"),
    input: {
      botId: "lead-one",
      projectId: ProjectId.make("project-1"),
      projectMemory: "Dirty one",
    },
  });
  expect(state.updateProfileContent).toHaveBeenCalledWith({
    environmentId: EnvironmentId.make("test-host"),
    input: {
      botId: "lead-one",
      projectId: ProjectId.make("project-2"),
      projectMemory: "Dirty two",
    },
  });
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
});

it("locks the editor controls when policy locks an individual Bot and disables temperament fill for custom avatars", async () => {
  setup(true, {
    withProvider: true,
    botModeEnabled: true,
    bots: {
      "lead-one": makeBot({
        id: "lead-one",
        name: "Lead One",
        avatar: { mode: "custom", customDataUrl: "data:image/webp;base64,aGVsbG8=" },
      }),
    },
  });
  await using screen = await render(<CollaborationSettingsPanel />);
  await userEvent.click(screen.getByRole("button", { name: "Edit Lead One" }));
  const dialog = page.getByRole("dialog");
  await expect.element(dialog.getByText("Edit Bot")).toBeVisible();
  await expect
    .element(dialog.getByRole("button", { name: "Fill model temperament draft" }))
    .toBeDisabled();

  state.managedPolicy = {
    organization: "Acme Corp",
    lockedSettings: ["collaboration.bots.lead-one"],
  };
  await screen.rerender(<CollaborationSettingsPanel />);
  await expect.element(dialog.getByRole("textbox", { name: "Bot name" })).toBeDisabled();
  await expect.element(dialog.getByRole("button", { name: "Save Bot" })).toBeDisabled();
});

it("configures and previews the chat avatar size in Bot management", async () => {
  setup(true, {
    withProvider: true,
    botModeEnabled: true,
    bots: {
      "lead-one": makeBot({
        id: "lead-one",
        name: "Lead One",
        role: "Project lead",
        avatar: { mode: "preset", presetId: "claude" },
      }),
    },
  });
  await using screen = await render(<CollaborationSettingsPanel />);

  expect(document.querySelector('[data-bot-avatar-size="chat-md"]')).not.toBeNull();
  const sizeSelect = screen.getByRole("combobox", { name: "Chat avatar size" });
  await expect.element(sizeSelect).toBeEnabled();
  await userEvent.click(sizeSelect);
  await userEvent.click(page.getByRole("option", { name: "Extra large", exact: true }));
  await expect.poll(() => state.update.mock.calls.length).toBe(1);
  expect(state.update).toHaveBeenLastCalledWith({
    collaboration: { botChatAvatarSize: "xl" },
  });

  state.settings = {
    ...state.settings,
    collaboration: { ...state.settings.collaboration, botChatAvatarSize: "xl" },
  };
  await screen.rerender(<CollaborationSettingsPanel />);
  expect(document.querySelector('[data-bot-avatar-size="chat-xl"]')).not.toBeNull();
  await expect
    .element(screen.getByRole("combobox", { name: "Chat avatar size" }))
    .toHaveTextContent("Extra large");
});

it("previews a fallback avatar and locks chat avatar size without write permission or when managed", async () => {
  setup(false, { botModeEnabled: true });
  await using locked = await render(<CollaborationSettingsPanel />);
  await expect.element(locked.getByRole("combobox", { name: "Chat avatar size" })).toBeDisabled();
  expect(document.querySelector('[data-bot-avatar-size="chat-md"] img')).not.toBeNull();
  expect(state.update).not.toHaveBeenCalled();

  setup(true, { botModeEnabled: true });
  state.managedPolicy = {
    organization: "Acme Corp",
    lockedSettings: ["collaboration.botChatAvatarSize"],
  };
  await using managed = await render(<CollaborationSettingsPanel />);
  await expect.element(managed.getByRole("combobox", { name: "Chat avatar size" })).toBeDisabled();
});

it("lists Bots with auto badges, toggles favorite and enabled, and confirms deletion", async () => {
  const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6.2-sol" };
  setup(true, {
    withProvider: true,
    botModeEnabled: true,
    bots: {
      "lead-one": makeBot({
        id: "lead-one",
        name: "Lead One",
        role: "Project lead",
        roleKind: "lead",
        modelBinding: "fixed",
        modelSelection,
      }),
      "helper-1": makeBot({
        id: "helper-1",
        name: "Helper",
        role: "Ephemeral helper",
        avatar: { mode: "preset", presetId: "claude" },
        memoryMode: "ephemeral",
      }),
      "helper-2": makeBot({
        id: "helper-2",
        name: "Helper Two",
        role: "Ephemeral helper two",
        avatar: { mode: "preset", presetId: "claude" },
        memoryMode: "ephemeral",
      }),
    },
  });
  await using screen = await render(<CollaborationSettingsPanel />);
  await expect.element(screen.getByText("Lead One")).toBeVisible();
  await expect.element(screen.getByText("Helper")).toBeVisible();
  const badges = [...document.querySelectorAll("[data-bot-avatar-badge]")].map(
    (element) => element.textContent,
  );
  // Two preset claude Bots share an avatar and receive stable auto badges.
  expect(badges).toContain("1");
  expect(badges).toContain("2");

  await userEvent.click(screen.getByRole("button", { name: "Favorite Lead One" }));
  await expect.poll(() => state.update.mock.calls.length).toBe(1);
  expect(state.update).toHaveBeenLastCalledWith({
    collaboration: { bots: { "lead-one": expect.objectContaining({ favorited: true }) } },
  });

  await userEvent.click(screen.getByRole("switch", { name: "Enable Lead One" }));
  await expect.poll(() => state.update.mock.calls.length).toBe(2);
  expect(state.update).toHaveBeenLastCalledWith({
    collaboration: { bots: { "lead-one": expect.objectContaining({ enabled: false }) } },
  });

  await userEvent.click(screen.getByRole("button", { name: "Delete Helper" }));
  const alert = page.getByRole("alertdialog");
  await expect
    .element(alert.getByText(/personal assets.*Project shared memory stays.*historical threads/))
    .toBeVisible();
  await userEvent.click(alert.getByRole("button", { name: "Delete Bot" }));
  await expect.poll(() => state.update.mock.calls.length).toBe(3);
  expect(state.update).toHaveBeenLastCalledWith({
    collaboration: { bots: { "helper-1": null } },
  });
});

it("edits persistent Bot SOUL and personal memory, and disables memory for ephemeral Bots", async () => {
  const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6.2-sol" };
  setup(true, {
    withProvider: true,
    botModeEnabled: true,
    bots: {
      "lead-one": makeBot({
        id: "lead-one",
        name: "Lead One",
        role: "Project lead",
        modelBinding: "fixed",
        modelSelection,
      }),
      "helper-1": makeBot({
        id: "helper-1",
        name: "Helper",
        role: "Ephemeral helper",
        memoryMode: "ephemeral",
      }),
    },
  });
  await using screen = await render(<CollaborationSettingsPanel />);

  await userEvent.click(screen.getByRole("button", { name: "Edit Lead One" }));
  const dialog = page.getByRole("dialog");
  await expect.element(dialog.getByRole("textbox", { name: "Bot SOUL" })).toHaveValue("Saved SOUL");
  await userEvent.click(dialog.getByRole("button", { name: "Advanced" }));
  await expect
    .element(dialog.getByRole("textbox", { name: "Global personal memory" }))
    .toHaveValue("Saved global memory");
  await userEvent.click(dialog.getByRole("button", { name: "Project", exact: true }));
  await expect
    .element(dialog.getByRole("textbox", { name: "Project personal memory" }))
    .toHaveValue("Saved project memory");
  await userEvent.click(dialog.getByRole("button", { name: "Fill model temperament draft" }));
  await expect
    .element(dialog.getByRole("textbox", { name: "Bot SOUL" }))
    .not.toHaveValue("Saved SOUL");
  await userEvent.fill(dialog.getByRole("textbox", { name: "Bot SOUL" }), "New SOUL");
  await userEvent.fill(
    dialog.getByRole("textbox", { name: "Project personal memory" }),
    "New project memory",
  );
  await userEvent.click(dialog.getByRole("button", { name: "Save Bot" }));
  await expect.poll(() => state.update.mock.calls.length).toBe(1);
  await expect.poll(() => state.updateProfileContent.mock.calls.length).toBe(1);
  expect(state.updateProfileContent).toHaveBeenCalledWith({
    environmentId: EnvironmentId.make("test-host"),
    input: {
      botId: "lead-one",
      soul: "New SOUL",
      projectId: ProjectId.make("project-1"),
      projectMemory: "New project memory",
    },
  });
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolver) => {
    resolve = resolver;
  });
  return { promise, resolve };
}

function profileSuccess(
  input: { readonly botId: string; readonly projectId?: ProjectId },
  values: { readonly soul: string; readonly globalMemory: string; readonly projectMemory: string },
) {
  return {
    _tag: "Success" as const,
    value: {
      botId: input.botId,
      soul: values.soul,
      globalMemory: values.globalMemory,
      projectMemory: values.projectMemory,
      soulUpdatedAt: null,
      globalMemoryUpdatedAt: null,
      projectMemoryUpdatedAt: null,
    },
  };
}

it("allows editing ephemeral Bot SOUL while locking personal memory", async () => {
  setup(true, {
    withProvider: true,
    botModeEnabled: true,
    bots: {
      "helper-1": makeBot({
        id: "helper-1",
        name: "Helper",
        role: "Ephemeral helper",
        memoryMode: "ephemeral",
      }),
    },
  });
  await using screen = await render(<CollaborationSettingsPanel />);
  await userEvent.click(screen.getByRole("button", { name: "Edit Helper" }));
  const dialog = page.getByRole("dialog");
  const soul = dialog.getByRole("textbox", { name: "Bot SOUL" });
  await expect.element(soul).toHaveValue("Saved SOUL");
  await expect.element(soul).toBeEnabled();
  await userEvent.click(dialog.getByRole("button", { name: "Advanced" }));
  await expect
    .element(dialog.getByRole("textbox", { name: "Global personal memory" }))
    .toBeDisabled();
  await expect
    .element(
      dialog.getByText(
        "Ephemeral Bots cannot store personal memory. Their SOUL still applies to every thread.",
      ),
    )
    .toBeVisible();
  await userEvent.fill(soul, "Ephemeral SOUL");
  await userEvent.click(dialog.getByRole("button", { name: "Save Bot" }));
  await expect.poll(() => state.updateProfileContent.mock.calls.length).toBe(1);
  expect(state.updateProfileContent).toHaveBeenCalledWith({
    environmentId: EnvironmentId.make("test-host"),
    input: { botId: "helper-1", soul: "Ephemeral SOUL" },
  });
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
});

it("keeps the editor draft open when metadata saves but SOUL or memory fails", async () => {
  setup(true, {
    withProvider: true,
    botModeEnabled: true,
    bots: {
      "lead-one": makeBot({
        id: "lead-one",
        name: "Lead One",
        role: "Project lead",
        modelBinding: "fixed",
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6.2-sol" },
      }),
    },
  });
  state.updateProfileContent.mockResolvedValueOnce({ _tag: "Failure" });
  await using screen = await render(<CollaborationSettingsPanel />);
  await userEvent.click(screen.getByRole("button", { name: "Edit Lead One" }));
  const dialog = page.getByRole("dialog");
  const soul = dialog.getByRole("textbox", { name: "Bot SOUL" });
  await expect.element(soul).toHaveValue("Saved SOUL");
  await userEvent.fill(soul, "Changed SOUL");
  await userEvent.click(dialog.getByRole("button", { name: "Save Bot" }));
  await expect.poll(() => state.updateProfileContent.mock.calls.length).toBe(1);
  expect(state.updateProfileContent).toHaveBeenLastCalledWith({
    environmentId: EnvironmentId.make("test-host"),
    input: { botId: "lead-one", soul: "Changed SOUL" },
  });
  await expect.element(dialog).toBeVisible();
  await expect.element(soul).toHaveValue("Changed SOUL");
  await expect.element(dialog.getByText("Bot saved, but SOUL and memory were not")).toBeVisible();
  await userEvent.click(dialog.getByRole("button", { name: "Save Bot" }));
  await expect.poll(() => state.updateProfileContent.mock.calls.length).toBe(2);
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
});

it("does not send empty memory after a failed read and saves metadata only", async () => {
  setup(true, {
    withProvider: true,
    botModeEnabled: true,
    bots: {
      "lead-one": makeBot({
        id: "lead-one",
        name: "Lead One",
        role: "Project lead",
        modelBinding: "fixed",
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6.2-sol" },
      }),
    },
  });
  state.getProfileContent.mockResolvedValueOnce({ _tag: "Failure" });
  await using screen = await render(<CollaborationSettingsPanel />);
  await userEvent.click(screen.getByRole("button", { name: "Edit Lead One" }));
  const dialog = page.getByRole("dialog");
  await expect
    .element(dialog.getByText("Could not load this Bot's SOUL and memory."))
    .toBeVisible();
  await expect.element(dialog.getByRole("textbox", { name: "Bot SOUL" })).toBeDisabled();
  await userEvent.click(dialog.getByRole("button", { name: "Advanced" }));
  await expect
    .element(dialog.getByRole("textbox", { name: "Global personal memory" }))
    .toBeDisabled();
  await userEvent.fill(dialog.getByRole("textbox", { name: "Bot name" }), "Renamed Lead");
  await userEvent.click(dialog.getByRole("button", { name: "Save Bot" }));
  await expect.poll(() => state.update.mock.calls.length).toBe(1);
  expect(state.updateProfileContent).not.toHaveBeenCalled();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
});

it("preserves SOUL and global edits while switching personal memory projects", async () => {
  setup(true, {
    withProvider: true,
    botModeEnabled: true,
    bots: {
      "lead-one": makeBot({
        id: "lead-one",
        name: "Lead One",
        role: "Project lead",
        modelBinding: "fixed",
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6.2-sol" },
      }),
    },
  });
  state.projects = [
    ...state.projects,
    {
      id: ProjectId.make("project-2"),
      environmentId: EnvironmentId.make("test-host"),
      title: "Second Project",
      workspaceRoot: "E:/work/second",
    },
  ];
  const projectTwoRead = deferred<ReturnType<typeof profileSuccess>>();
  state.getProfileContent.mockImplementation(
    ({ input }: { input: { botId: string; projectId?: ProjectId } }) =>
      input.projectId === ProjectId.make("project-2")
        ? projectTwoRead.promise
        : Promise.resolve(
            profileSuccess(input, {
              soul: "Saved SOUL",
              globalMemory: "Saved global memory",
              projectMemory: "Saved project memory",
            }),
          ),
  );
  await using screen = await render(<CollaborationSettingsPanel />);
  await userEvent.click(screen.getByRole("button", { name: "Edit Lead One" }));
  const dialog = page.getByRole("dialog");
  const soul = dialog.getByRole("textbox", { name: "Bot SOUL" });
  await userEvent.click(dialog.getByRole("button", { name: "Advanced" }));
  const globalMemory = dialog.getByRole("textbox", { name: "Global personal memory" });
  await expect.element(soul).toHaveValue("Saved SOUL");
  await userEvent.fill(soul, "Edited soul");
  await userEvent.fill(globalMemory, "Edited global");
  await userEvent.click(dialog.getByRole("button", { name: "Project", exact: true }));
  await userEvent.click(dialog.getByRole("combobox", { name: "Personal memory project" }));
  await userEvent.click(page.getByRole("option", { name: "Second Project", exact: true }));
  await expect
    .element(dialog.getByRole("textbox", { name: "Project personal memory" }))
    .toBeDisabled();
  await userEvent.fill(soul, "Edited soul while loading");
  projectTwoRead.resolve(
    profileSuccess(
      { botId: "lead-one", projectId: ProjectId.make("project-2") },
      {
        soul: "Server soul must not win",
        globalMemory: "Server global must not win",
        projectMemory: "Project Two memory",
      },
    ),
  );
  const projectMemory = dialog.getByRole("textbox", { name: "Project personal memory" });
  await expect.element(projectMemory).toHaveValue("Project Two memory");
  await expect.element(soul).toHaveValue("Edited soul while loading");
  await userEvent.click(dialog.getByRole("button", { name: "Global", exact: true }));
  await expect.element(globalMemory).toHaveValue("Edited global");
  await userEvent.click(dialog.getByRole("button", { name: "Project", exact: true }));
  await userEvent.fill(
    dialog.getByRole("textbox", { name: "Project personal memory" }),
    "Edited project memory",
  );
  await userEvent.click(dialog.getByRole("button", { name: "Save Bot" }));
  await expect.poll(() => state.updateProfileContent.mock.calls.length).toBe(1);
  expect(state.updateProfileContent).toHaveBeenLastCalledWith({
    environmentId: EnvironmentId.make("test-host"),
    input: {
      botId: "lead-one",
      soul: "Edited soul while loading",
      globalMemory: "Edited global",
      projectId: ProjectId.make("project-2"),
      projectMemory: "Edited project memory",
    },
  });
});

it("loads personal memory before allowing edits when switching ephemeral to persistent", async () => {
  setup(true, {
    withProvider: true,
    botModeEnabled: true,
    bots: {
      "helper-1": makeBot({
        id: "helper-1",
        name: "Helper",
        role: "Ephemeral helper",
        memoryMode: "ephemeral",
      }),
    },
  });
  const personalRead = deferred<ReturnType<typeof profileSuccess>>();
  let calls = 0;
  state.getProfileContent.mockImplementation(
    ({ input }: { input: { botId: string; projectId?: ProjectId } }) => {
      calls += 1;
      return calls === 1
        ? Promise.resolve(
            profileSuccess(input, {
              soul: "Ephemeral SOUL",
              globalMemory: "Stale global",
              projectMemory: "Stale project",
            }),
          )
        : personalRead.promise;
    },
  );
  await using screen = await render(<CollaborationSettingsPanel />);
  await userEvent.click(screen.getByRole("button", { name: "Edit Helper" }));
  const dialog = page.getByRole("dialog");
  await expect
    .element(dialog.getByRole("textbox", { name: "Bot SOUL" }))
    .toHaveValue("Ephemeral SOUL");
  await userEvent.click(dialog.getByRole("button", { name: "Advanced" }));
  await userEvent.click(dialog.getByRole("combobox", { name: "Bot memory mode" }));
  await userEvent.click(page.getByRole("option", { name: "Persistent", exact: true }));
  await expect
    .element(dialog.getByRole("textbox", { name: "Global personal memory" }))
    .toBeDisabled();
  await expect.element(dialog.getByRole("button", { name: "Save Bot" })).toBeDisabled();
  personalRead.resolve(
    profileSuccess(
      { botId: "helper-1", projectId: ProjectId.make("project-1") },
      {
        soul: "Server soul must not win",
        globalMemory: "Loaded global",
        projectMemory: "Loaded project",
      },
    ),
  );
  const globalMemory = dialog.getByRole("textbox", { name: "Global personal memory" });
  await expect.element(globalMemory).toHaveValue("Loaded global");
  await expect
    .element(dialog.getByRole("textbox", { name: "Bot SOUL" }))
    .toHaveValue("Ephemeral SOUL");
  await userEvent.fill(globalMemory, "New global");
  await userEvent.click(dialog.getByRole("button", { name: "Save Bot" }));
  await expect.poll(() => state.updateProfileContent.mock.calls.length).toBe(1);
  expect(state.updateProfileContent).toHaveBeenCalledWith({
    environmentId: EnvironmentId.make("test-host"),
    input: { botId: "helper-1", globalMemory: "New global" },
  });
});

it("resets shared memory while switching projects and ignores stale reads", async () => {
  setup(true, { withProvider: true, botModeEnabled: true });
  state.projects = [
    ...state.projects,
    {
      id: ProjectId.make("project-2"),
      environmentId: EnvironmentId.make("test-host"),
      title: "Second Project",
      workspaceRoot: "E:/work/second",
    },
  ];
  const projectTwoRead = deferred<{
    _tag: "Success";
    value: { projectId: ProjectId; content: string; updatedAt: null };
  }>();
  state.getProjectMemory.mockImplementation(({ input }: { input: { projectId: ProjectId } }) =>
    input.projectId === ProjectId.make("project-2")
      ? projectTwoRead.promise
      : Promise.resolve({
          _tag: "Success" as const,
          value: {
            projectId: input.projectId,
            content: "Project one memory",
            updatedAt: null,
          },
        }),
  );
  await using screen = await render(<CollaborationSettingsPanel />);
  const textarea = screen.getByRole("textbox", { name: "Project shared memory" });
  await expect.element(textarea).toHaveValue("Project one memory");
  const save = screen.getByRole("button", { name: "Save" });
  const clear = screen.getByRole("button", { name: "Clear" });
  await expect.element(save).toBeEnabled();
  await userEvent.click(screen.getByRole("combobox", { name: "Shared memory project" }));
  await userEvent.click(page.getByRole("option", { name: "Second Project", exact: true }));
  await expect.element(textarea).toHaveValue("");
  await expect.element(save).toBeDisabled();
  await expect.element(clear).toBeDisabled();
  await userEvent.click(screen.getByRole("combobox", { name: "Shared memory project" }));
  await userEvent.click(page.getByRole("option", { name: "J3 Project", exact: true }));
  await expect.element(textarea).toHaveValue("Project one memory");
  projectTwoRead.resolve({
    _tag: "Success",
    value: {
      projectId: ProjectId.make("project-2"),
      content: "Stale project two memory",
      updatedAt: null,
    },
  });
  await Promise.resolve();
  await Promise.resolve();
  await expect.element(textarea).toHaveValue("Project one memory");
});

it("localizes template names and roles while keeping ASCII template IDs", async () => {
  setup(true, { withProvider: true, botModeEnabled: true });
  await using screen = await render(<CollaborationSettingsPanel />, { locale: "zh" });
  await userEvent.click(screen.getByRole("button", { name: "从模板创建" }));
  await userEvent.click(page.getByRole("menuitem", { name: /工程师/ }));
  const dialog = page.getByRole("dialog");
  await expect.element(dialog.getByRole("textbox", { name: "Bot 名称" })).toHaveValue("工程师");
  await expect.element(dialog.getByRole("textbox", { name: "Bot 角色" })).toHaveValue("实现");
  await userEvent.click(dialog.getByRole("button", { name: "高级" }));
  await expect.element(dialog.getByRole("textbox", { name: "Bot ID" })).toHaveValue("engineer");
});
