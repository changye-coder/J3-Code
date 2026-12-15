import {
  type CollaborationModelProfiles,
  DEFAULT_UNIFIED_SETTINGS,
  EnvironmentId,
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
    environment: { environmentId: EnvironmentId.make("test-host"), serverConfig: {} },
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
  state.update.mockClear();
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
  expect(state.update).toHaveBeenLastCalledWith({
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
  });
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

  expect(state.update).toHaveBeenLastCalledWith({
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
  });
});

it("adds a custom profile key", async () => {
  setup(true, { withProvider: true });
  await using screen = await render(<CollaborationSettingsPanel />);

  await userEvent.click(screen.getByRole("button", { name: "Add profile" }));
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

  expect(state.update).toHaveBeenLastCalledWith({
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
  });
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
  await expect.element(screen.getByRole("button", { name: "Add profile" })).toBeDisabled();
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
