import {
  type CollaborationModelProfiles,
  DEFAULT_UNIFIED_SETTINGS,
  EnvironmentId,
  type ManagedPolicySummary,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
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

vi.mock("./SettingsScopeContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./SettingsScopeContext")>()),
  useSettingsScope: () => ({
    environment: {
      environmentId: EnvironmentId.make("test-host"),
      serverConfig: state.managedPolicy === undefined ? {} : { managedPolicy: state.managedPolicy },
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
  } = {},
) {
  const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6.2-sol" };
  state.canWrite = canWrite;
  state.managedPolicy = undefined;
  state.settings = {
    ...DEFAULT_UNIFIED_SETTINGS,
    collaboration: {
      ...DEFAULT_UNIFIED_SETTINGS.collaboration,
      defaultPlanner: modelSelection,
      defaultWorker: { modelSelection, isolation: "shared" },
      ...(options.modelProfiles === undefined ? {} : { modelProfiles: options.modelProfiles }),
    },
  };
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
  await userEvent.click(dialog.getByRole("combobox", { name: "Light task effort" }));
  await userEvent.click(page.getByRole("option", { name: "Medium", exact: true }));

  await userEvent.fill(dialog.getByRole("textbox", { name: "New strength" }), "tests");
  await userEvent.click(dialog.getByRole("button", { name: "Add strength" }));
  await userEvent.click(dialog.getByRole("button", { name: "trivial" }));
  await userEvent.fill(dialog.getByRole("textbox", { name: "Note" }), "Updated note");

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
