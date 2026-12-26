import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";

import type { ProviderOptionSelection } from "@t3tools/contracts/model";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { getProviderOptionDescriptors } from "@t3tools/shared/model";

import type { ModelOption } from "../../lib/modelOptions";
import { appAtomRegistry } from "../../state/atom-registry";
import { modelOptionMemoryAtom } from "../../state/use-composer-drafts";
import {
  rememberModelOptions,
  withRememberedModelOptions,
} from "../../state/use-model-option-memory";
import {
  botEditableOptionDescriptors,
  botIdentityLockedForThread,
  botPickerUnavailableReason,
  canCommitPendingModel,
  filterBotEffortOptionSelection,
  homeChatLockedModelSelection,
  isBotEffortOptionKey,
  isValidFixedBotQueuedEditSelection,
  favoriteCatalogModels,
  filterBotPickerEntries,
  pendingModelAfterPress,
} from "./thread-settings-sheet-state";

function modelOption(
  model: string,
  options: ReadonlyArray<ProviderOptionSelection> = [],
): ModelOption {
  return {
    key: `codex:${model}`,
    slug: model,
    label: model,
    subtitle: "",
    providerKey: "codex",
    providerLabel: "Codex",
    providerDriver: "codex",
    isDefault: false,
    isLegacy: false,
    capabilities: {
      optionDescriptors: [
        {
          id: "effort",
          label: "Reasoning",
          type: "select",
          options: [
            { id: "medium", label: "Medium", isDefault: true },
            { id: "high", label: "High" },
          ],
          currentValue: "medium",
        },
        {
          id: "serviceTier",
          label: "Service Tier",
          type: "select",
          options: [
            { id: "default", label: "Standard", isDefault: true },
            { id: "priority", label: "Fast" },
          ],
          currentValue: "default",
        },
      ],
    },
    selection: {
      instanceId: ProviderInstanceId.make("codex"),
      model,
      options,
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  appAtomRegistry.set(modelOptionMemoryAtom, {});
});

describe("thread settings sheet state", () => {
  it("excludes a retired selection from the visible favorites", () => {
    const retired = { ...modelOption("old"), isRetired: true };
    expect(
      favoriteCatalogModels(
        [{ providerKey: "codex", providerLabel: "Codex", models: [retired, modelOption("new")] }],
        new Set([retired.key]),
      ),
    ).toEqual([]);
  });

  it("restores remembered options when switching models", () => {
    const remembered = [
      { id: "effort", value: "high" },
      { id: "serviceTier", value: "priority" },
    ];
    const pressed = modelOption("gpt-other");
    rememberModelOptions({ ...pressed.selection, options: remembered });

    const pending = pendingModelAfterPress({
      pressed,
      pressedIsApplied: false,
      restoreSelection: withRememberedModelOptions,
    });

    expect(pending?.selection).toEqual({ ...pressed.selection, options: remembered });
    const preview = getProviderOptionDescriptors({
      caps: pressed.capabilities!,
      selections: pending?.selection.options,
    });
    expect(preview.map(({ id, currentValue }) => ({ id, value: currentValue }))).toEqual(
      remembered,
    );
    expect(pending?.selection).toEqual(withRememberedModelOptions(pressed.selection));
  });

  it("cannot select a model after sign-out removes it from the catalog", () => {
    const pending = modelOption("gemini-native");
    const group = { providerKey: "codex", providerLabel: "Codex", models: [pending] };

    expect(canCommitPendingModel(pending, [group])).toBe(true);
    expect(canCommitPendingModel(pending, [])).toBe(false);
    expect(
      canCommitPendingModel(pending, [
        {
          ...group,
          models: [{ ...pending, isUnavailable: true }],
        },
      ]),
    ).toBe(false);
  });
});

describe("botIdentityLockedForThread", () => {
  it("locks Bot identity only for Bot Home Chats", () => {
    expect(botIdentityLockedForThread({ botHomeChat: true })).toBe(true);
    expect(botIdentityLockedForThread({ botHomeChat: false })).toBe(false);
    expect(botIdentityLockedForThread({})).toBe(false);
  });
});

describe("homeChatLockedModelSelection", () => {
  const selection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };

  it("keeps only the bound model selectable on a locked Home Chat", () => {
    expect(homeChatLockedModelSelection({ botIdentityLocked: true, selection })).toEqual(selection);
    expect(homeChatLockedModelSelection({ botIdentityLocked: false, selection })).toBeNull();
    expect(homeChatLockedModelSelection({ botIdentityLocked: true, selection: null })).toBeNull();
  });
});

describe("Bot effort option rule", () => {
  it("matches the server isBotEffort option ids case-insensitively", () => {
    for (const id of [
      "reasoning_effort",
      "reasoning-effort",
      "ReasoningEffort",
      "effort",
      "thought_level",
      "thinking",
      "thinking_level",
      "thinking-effort",
      "thinkingBudget",
      "thinking_tokens",
      "thinkingMode",
    ]) {
      expect(isBotEffortOptionKey(id), id).toBe(true);
    }
    for (const id of ["fastMode", "serviceTier", "reasoningSummary", "temperature", "verbosity"]) {
      expect(isBotEffortOptionKey(id), id).toBe(false);
    }
  });

  it("exposes only effort descriptors on Bot-bound threads", () => {
    const descriptors = [
      { id: "reasoning_effort", label: "Reasoning" },
      { id: "serviceTier", label: "Service tier" },
      { id: "thinkingBudget", label: "Thinking budget" },
      { id: "fastMode", label: "Fast mode" },
    ];
    expect(botEditableOptionDescriptors(descriptors, { botBound: true }).map((d) => d.id)).toEqual([
      "reasoning_effort",
      "thinkingBudget",
    ]);
    expect(botEditableOptionDescriptors(descriptors, { botBound: false })).toEqual(descriptors);
  });

  it("keeps baseline non-effort options while applying only effort picks", () => {
    expect(
      filterBotEffortOptionSelection(
        [
          { id: "serviceTier", value: "priority" },
          { id: "reasoning_effort", value: "medium" },
        ],
        [
          { id: "reasoning_effort", value: "high" },
          { id: "fastMode", value: true },
        ],
      ),
    ).toEqual([
      { id: "serviceTier", value: "priority" },
      { id: "reasoning_effort", value: "high" },
    ]);
    expect(filterBotEffortOptionSelection(undefined, undefined)).toBeUndefined();
  });
});

describe("filterBotPickerEntries", () => {
  const bots = [
    { id: "lead", name: "Lead", role: "Project lead", favorited: true },
    { id: "engineer", name: "Engineer", role: "Implementation", favorited: false },
  ];

  it("limits results to favorited Bots while searching from the Favorites rail", () => {
    expect(filterBotPickerEntries(bots, "eng", true)).toEqual([]);
    expect(filterBotPickerEntries(bots, "lead", true).map((bot) => bot.id)).toEqual(["lead"]);
    expect(filterBotPickerEntries(bots, "eng", false).map((bot) => bot.id)).toEqual(["engineer"]);
  });

  it("shows all favorited Bots when the search query is empty", () => {
    expect(filterBotPickerEntries(bots, "", true).map((bot) => bot.id)).toEqual(["lead"]);
    expect(filterBotPickerEntries(bots, "", false).map((bot) => bot.id)).toEqual([
      "lead",
      "engineer",
    ]);
  });
});

describe("botPickerUnavailableReason", () => {
  const codex = ProviderInstanceId.make("codex");
  const other = ProviderInstanceId.make("claude");
  const groups = [
    {
      providerKey: "codex",
      providerLabel: "Codex",
      models: [
        modelOption("gpt-5.4"),
        { ...modelOption("old-model"), isUnavailable: true },
        { ...modelOption("hidden-model"), isHidden: true },
      ],
    },
  ];
  const selection = (instanceId: ProviderInstanceId, model: string) => ({
    instanceId,
    model,
  });

  it("allows auto-dispatch and compatible fixed Bots", () => {
    expect(
      botPickerUnavailableReason({
        modelBinding: "auto",
        modelSelection: selection(other, "anything"),
        lockedProviderInstanceId: codex,
        providerGroups: groups,
      }),
    ).toBeNull();
    expect(
      botPickerUnavailableReason({
        modelBinding: "fixed",
        modelSelection: selection(codex, "gpt-5.4"),
        lockedProviderInstanceId: codex,
        providerGroups: groups,
      }),
    ).toBeNull();
  });

  it("marks fixed Bots incompatible with the locked provider or with unavailable models", () => {
    expect(
      botPickerUnavailableReason({
        modelBinding: "fixed",
        modelSelection: selection(other, "gpt-5.4"),
        lockedProviderInstanceId: codex,
        providerGroups: groups,
      }),
    ).toBe("provider_locked");
    expect(
      botPickerUnavailableReason({
        modelBinding: "fixed",
        modelSelection: selection(codex, "missing-model"),
        lockedProviderInstanceId: codex,
        providerGroups: groups,
      }),
    ).toBe("model_unavailable");
    expect(
      botPickerUnavailableReason({
        modelBinding: "fixed",
        modelSelection: selection(codex, "old-model"),
        lockedProviderInstanceId: codex,
        providerGroups: groups,
      }),
    ).toBe("model_unavailable");
    expect(
      botPickerUnavailableReason({
        modelBinding: "fixed",
        modelSelection: selection(codex, "hidden-model"),
        lockedProviderInstanceId: codex,
        providerGroups: groups,
      }),
    ).toBe("model_unavailable");
    expect(
      botPickerUnavailableReason({
        modelBinding: "fixed",
        modelSelection: null,
        lockedProviderInstanceId: codex,
        providerGroups: groups,
      }),
    ).toBe("model_unavailable");
  });
});

describe("isValidFixedBotQueuedEditSelection", () => {
  const codexA = ProviderInstanceId.make("codex-a");
  const codexB = ProviderInstanceId.make("codex-b");
  const claude = ProviderInstanceId.make("claude");
  const fixedSelection = { instanceId: codexA, model: "gpt-5.4" };
  const providers = [
    { instanceId: codexA, driver: "codex" },
    { instanceId: codexB, driver: "codex" },
    { instanceId: claude, driver: "claude" },
  ];

  it("allows the fixed instance and a same-model pooled thread instance", () => {
    expect(
      isValidFixedBotQueuedEditSelection({
        fixedSelection,
        threadSelection: { instanceId: codexA, model: "gpt-5.4" },
        draftSelection: { instanceId: codexA, model: "gpt-5.4" },
        providers,
      }),
    ).toBe(true);
    expect(
      isValidFixedBotQueuedEditSelection({
        fixedSelection,
        threadSelection: { instanceId: codexB, model: "gpt-5.4" },
        draftSelection: { instanceId: codexB, model: "gpt-5.4" },
        providers,
      }),
    ).toBe(true);
  });

  it("rejects other instances, drivers, and models", () => {
    expect(
      isValidFixedBotQueuedEditSelection({
        fixedSelection,
        threadSelection: { instanceId: codexA, model: "gpt-5.4" },
        draftSelection: { instanceId: codexB, model: "gpt-5.4" },
        providers,
      }),
    ).toBe(false);
    expect(
      isValidFixedBotQueuedEditSelection({
        fixedSelection,
        threadSelection: { instanceId: codexB, model: "gpt-5.4" },
        draftSelection: { instanceId: codexB, model: "gpt-5.4" },
        providers: [
          { instanceId: codexA, driver: "codex" },
          { instanceId: codexB, driver: "claude" },
        ],
      }),
    ).toBe(false);
    expect(
      isValidFixedBotQueuedEditSelection({
        fixedSelection,
        threadSelection: { instanceId: codexB, model: "gpt-5.4" },
        draftSelection: { instanceId: codexB, model: "gpt-6" },
        providers,
      }),
    ).toBe(false);
  });
});
