import type { BotId, CollaborationBotProfile } from "@t3tools/contracts/bot";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { ProviderModelPicker } from "./ProviderModelPicker";
import type { BotPickerConfig } from "./botPickerTypes";

const instanceId = ProviderInstanceId.make("codex");

const providerEntries = deriveProviderInstanceEntries([
  {
    instanceId,
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
  },
]);

const modelOptionsByInstance = new Map([
  [
    instanceId,
    [
      { slug: "gpt-5.4", name: "GPT-5.4" },
      { slug: "gpt-6", name: "GPT-6" },
    ],
  ],
]);

const updatedAt = "2026-12-14T00:00:00.000Z";

function bot(overrides: Partial<CollaborationBotProfile> & { readonly id: string }) {
  return {
    name: "Lead",
    role: "Project lead",
    roleKind: "lead",
    enabled: true,
    favorited: true,
    modelBinding: "fixed",
    modelSelection: { instanceId, model: "gpt-5.4" },
    memoryMode: "persistent",
    avatar: { mode: "preset", presetId: "claude" },
    specialties: ["architecture"],
    mountedSkills: [],
    updatedAt,
    ...overrides,
  } satisfies CollaborationBotProfile;
}

const leadBot = bot({ id: "lead-bot" });
const reviewerBot = bot({
  id: "reviewer-bot",
  name: "Reviewer",
  role: "Independent reviewer",
  roleKind: "worker",
  favorited: false,
  modelBinding: "auto",
  modelSelection: null,
  specialties: ["code review"],
});
const helperBot = bot({
  id: "helper-bot",
  name: "Helper",
  role: "Ephemeral helper",
  roleKind: "both",
  favorited: true,
  modelBinding: "auto",
  modelSelection: null,
  memoryMode: "ephemeral",
  avatar: { mode: "preset", presetId: "grok", badgeText: "临" },
  specialties: ["research"],
});

function BotPicker(props: {
  readonly bots?: ReadonlyArray<CollaborationBotProfile>;
  readonly initialActiveBotId?: BotId | null;
  readonly onBotSelect?: (botId: BotId) => void;
  readonly onToggleFavoriteBot?: (botId: BotId, favorited: boolean) => void;
  readonly docked?: boolean;
  readonly effortColumn?: React.ReactNode;
  readonly triggerSuffix?: React.ReactNode;
  readonly lockedProvider?: ProviderDriverKind | null;
  readonly onModelSelect?: (instanceId: ProviderInstanceId, model: string) => void;
  readonly modelOptions?: ReadonlyMap<
    ProviderInstanceId,
    ReadonlyArray<{ readonly slug: string; readonly name: string }>
  >;
  readonly instanceEntries?: ReturnType<typeof deriveProviderInstanceEntries>;
  readonly botLocked?: boolean;
  readonly lockedBotLabel?: string | null;
}) {
  const [activeBotId, setActiveBotId] = useState<BotId | null>(props.initialActiveBotId ?? null);
  const [bots, setBots] = useState<ReadonlyArray<CollaborationBotProfile>>(props.bots ?? []);
  const botPicker: BotPickerConfig | undefined =
    props.bots === undefined
      ? undefined
      : {
          bots,
          activeBotId,
          botLocked: props.botLocked,
          lockedBotLabel: props.lockedBotLabel,
          onBotSelect: (botId) => {
            setActiveBotId(botId);
            props.onBotSelect?.(botId);
          },
          onToggleFavoriteBot: (botId, favorited) => {
            props.onToggleFavoriteBot?.(botId, favorited);
            setBots((current) =>
              current.map((candidate) =>
                candidate.id === botId ? { ...candidate, favorited } : candidate,
              ),
            );
          },
        };
  return (
    <>
      <output aria-label="Selected Bot">{activeBotId ?? "none"}</output>
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={instanceId}
        model="gpt-5.4"
        lockedProvider={props.lockedProvider ?? null}
        instanceEntries={props.instanceEntries ?? providerEntries}
        modelOptionsByInstance={props.modelOptions ?? modelOptionsByInstance}
        triggerAriaLabel="Choose model"
        onInstanceModelChange={(selectedInstanceId, model) =>
          props.onModelSelect?.(selectedInstanceId, model)
        }
        botPicker={botPicker}
        {...(props.docked
          ? {
              effortColumn: props.effortColumn ?? <div>Effort levels</div>,
              footer: <div>Footer</div>,
            }
          : {})}
        {...(props.triggerSuffix === undefined ? {} : { triggerSuffix: props.triggerSuffix })}
      />
    </>
  );
}

it("shows no Bots category or Bot visuals when Labs is off", async () => {
  await using screen = await render(<BotPicker />);
  await page.getByRole("button", { name: "Choose model" }).click();
  await expect.element(page.getByPlaceholder("Search models...")).toBeVisible();
  expect(page.getByRole("button", { name: "Bots" }).elements()).toHaveLength(0);
  expect(screen.container.querySelector('[data-bot-avatar="true"]')).toBeNull();
});

it("lists enabled Bots, auto-numbers matching avatars, and selects a Bot", async () => {
  const onBotSelect = vi.fn();
  await using _screen = await render(
    <BotPicker bots={[leadBot, reviewerBot, helperBot]} onBotSelect={onBotSelect} />,
  );
  await page.getByRole("button", { name: "Choose model" }).click();
  await page.getByRole("button", { name: "Bots" }).click();
  const lead = page.getByRole("option", { name: /Lead/ });
  const reviewer = page.getByRole("option", { name: /Reviewer/ });
  const helper = page.getByRole("option", { name: /Helper/ });
  await expect.element(lead).toBeVisible();
  await expect.element(reviewer).toBeVisible();
  await expect.element(helper).toBeVisible();
  expect(lead.element().querySelector('[data-bot-avatar-badge="true"]')?.textContent).toBe("1");
  expect(reviewer.element().querySelector('[data-bot-avatar-badge="true"]')?.textContent).toBe("2");
  expect(helper.element().querySelector('[data-bot-avatar-badge="true"]')?.textContent).toBe("临");

  await reviewer.click();
  await vi.waitFor(() => expect(onBotSelect).toHaveBeenCalledWith("reviewer-bot"));
  await expect
    .element(page.getByRole("status", { name: "Selected Bot" }))
    .toHaveTextContent("reviewer-bot");
});

it("shows favorited Bots in Favorites and searches by role, specialty, and model", async () => {
  await using _screen = await render(<BotPicker bots={[leadBot, reviewerBot, helperBot]} />);
  await page.getByRole("button", { name: "Choose model" }).click();
  await page.getByRole("button", { name: "Favorites" }).click();
  await expect.element(page.getByRole("option", { name: /Lead/ })).toBeVisible();
  await expect.element(page.getByRole("option", { name: /Helper/ })).toBeVisible();
  await expect.element(page.getByRole("option", { name: /Reviewer/ })).not.toBeInTheDocument();

  const search = page.getByPlaceholder("Search models...");
  await search.fill("architecture");
  await expect.element(page.getByRole("option", { name: /Lead/ })).toBeVisible();
  await expect.element(page.getByRole("option", { name: /Helper/ })).not.toBeInTheDocument();

  await search.fill("ephemeral");
  await expect.element(page.getByRole("option", { name: /Helper/ })).toBeVisible();

  await search.fill("gpt-5.4");
  await expect.element(page.getByRole("option", { name: /Lead/ })).toBeVisible();

  await search.fill("no such bot");
  await expect.element(page.getByRole("option", { name: /Lead/ })).not.toBeInTheDocument();
});

it("renders the active Bot pill and bound-model effort column", async () => {
  await using screen = await render(
    <BotPicker
      bots={[leadBot, helperBot]}
      initialActiveBotId="lead-bot"
      docked
      effortColumn={<div data-testid="effort-column">Bound model effort</div>}
      triggerSuffix={<span>high</span>}
    />,
  );
  const trigger = screen.container.querySelector("[data-chat-provider-model-picker]");
  expect(trigger?.textContent).toContain("Lead");
  expect(trigger?.textContent).toContain("·");
  expect(trigger?.textContent).toContain("high");
  expect(trigger?.querySelector('[data-bot-avatar="true"]')).not.toBeNull();

  await page.getByRole("button", { name: "Choose model" }).click();
  await expect.element(page.getByText("Bound model effort")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Bots" })).toBeVisible();
  expect(
    page.getByText("Auto-dispatch picks the best available model for each task.").elements(),
  ).toHaveLength(0);
});

it("shows an auto-dispatch notice for an active ephemeral Bot", async () => {
  await using screen = await render(
    <BotPicker
      bots={[leadBot, helperBot]}
      initialActiveBotId="helper-bot"
      docked
      effortColumn={<div data-testid="effort-column">Bound model effort</div>}
    />,
  );
  const trigger = screen.container.querySelector("[data-chat-provider-model-picker]");
  expect(trigger?.textContent).toContain("Helper");
  await page.getByRole("button", { name: "Choose model" }).click();
  await expect
    .element(page.getByText("Auto-dispatch picks the best available model for each task."))
    .toBeVisible();
});

it("toggles a Bot favorite from its star without selecting it and updates Favorites", async () => {
  const onBotSelect = vi.fn();
  const onToggleFavoriteBot = vi.fn();
  await using _screen = await render(
    <BotPicker
      bots={[leadBot, reviewerBot]}
      onBotSelect={onBotSelect}
      onToggleFavoriteBot={onToggleFavoriteBot}
    />,
  );
  await page.getByRole("button", { name: "Choose model" }).click();
  await page.getByRole("button", { name: "Bots" }).click();
  const reviewer = page.getByRole("option", { name: /Reviewer/ });
  await expect.element(reviewer).toBeVisible();
  await reviewer.getByRole("button", { name: "Add to favorites" }).click();
  await vi.waitFor(() => expect(onToggleFavoriteBot).toHaveBeenCalledWith("reviewer-bot", true));
  expect(onBotSelect).not.toHaveBeenCalled();
  await expect
    .element(page.getByRole("status", { name: "Selected Bot" }))
    .toHaveTextContent("none");

  await page.getByRole("button", { name: "Favorites" }).click();
  const favoritedReviewer = page.getByRole("option", { name: /Reviewer/ });
  await expect.element(favoritedReviewer).toBeVisible();
  await favoritedReviewer.getByRole("button", { name: "Remove from favorites" }).click();
  await vi.waitFor(() => expect(onToggleFavoriteBot).toHaveBeenCalledWith("reviewer-bot", false));
  await expect.element(page.getByRole("option", { name: /Reviewer/ })).not.toBeInTheDocument();
  expect(onBotSelect).not.toHaveBeenCalled();
});

it("searches all models from a Bot tab and all enabled Bots from Favorites", async () => {
  await using _screen = await render(
    <BotPicker bots={[leadBot, reviewerBot]} initialActiveBotId="lead-bot" />,
  );
  await page.getByRole("button", { name: "Choose model" }).click();
  const search = page.getByPlaceholder("Search models...");
  await search.fill("gpt-6");
  await expect.element(page.getByRole("option", { name: /GPT-6/ })).toBeVisible();

  await userEvent.keyboard("{Escape}");
  await page.getByRole("button", { name: "Choose model" }).click();
  await page.getByRole("button", { name: "Favorites" }).click();
  await search.fill("independent");
  await expect.element(page.getByRole("option", { name: /Reviewer/ })).toBeVisible();
});

it("disables fixed Bots whose model is unavailable or incompatible with the locked provider", async () => {
  const onBotSelect = vi.fn();
  const missingModelBot = bot({
    id: "missing-bot",
    name: "Missing Model Bot",
    modelSelection: { instanceId, model: "gpt-missing" },
  });
  await using _screen = await render(
    <BotPicker bots={[missingModelBot]} onBotSelect={onBotSelect} />,
  );
  await page.getByRole("button", { name: "Choose model" }).click();
  await page.getByRole("button", { name: "Bots" }).click();
  const unavailable = page.getByRole("option", { name: /Missing Model Bot/ });
  await expect.element(unavailable).toBeVisible();
  expect(unavailable.element().textContent).toContain("Unavailable");
  expect(unavailable.element().getAttribute("aria-disabled")).toBe("true");
  unavailable.element().dispatchEvent(new MouseEvent("click", { bubbles: true }));
  expect(onBotSelect).not.toHaveBeenCalled();
});

it("disables fixed Bots whose provider conflicts with the locked provider", async () => {
  const onBotSelect = vi.fn();
  await using _screen = await render(
    <BotPicker
      bots={[leadBot]}
      initialActiveBotId="lead-bot"
      onBotSelect={onBotSelect}
      lockedProvider={ProviderDriverKind.make("cursor")}
    />,
  );
  await page.getByRole("button", { name: "Choose model" }).click();
  const incompatible = page.getByRole("option", { name: /Lead/ });
  await expect.element(incompatible).toBeVisible();
  expect(incompatible.element().textContent).toContain("Unavailable");
  expect(incompatible.element().getAttribute("aria-disabled")).toBe("true");
  incompatible.element().dispatchEvent(new MouseEvent("click", { bubbles: true }));
  expect(onBotSelect).not.toHaveBeenCalled();
});

it("switches from an active Bot to its same underlying plain model with ArrowRight", async () => {
  const onModelSelect = vi.fn();
  const namedModelOptions = new Map([
    [
      instanceId,
      [
        { slug: "gpt-5.4", name: "Sol Prime" },
        { slug: "gpt-6", name: "GPT-6" },
      ],
    ],
  ]);
  await using _screen = await render(
    <BotPicker
      bots={[leadBot]}
      initialActiveBotId="lead-bot"
      docked
      modelOptions={namedModelOptions}
      onModelSelect={onModelSelect}
    />,
  );
  await page.getByRole("button", { name: "Choose model" }).click();
  const search = page.getByPlaceholder("Search models...");
  await search.fill("Sol Prime");
  await expect.element(page.getByRole("option", { name: /Sol Prime/ })).toBeVisible();
  await userEvent.keyboard("{End}");
  await userEvent.keyboard("{ArrowRight}");
  await vi.waitFor(() => expect(onModelSelect).toHaveBeenCalledWith(instanceId, "gpt-5.4"));
});

it("disables fixed Bots bound to a disabled provider with a cached catalog", async () => {
  const onBotSelect = vi.fn();
  const disabledEntries = deriveProviderInstanceEntries([
    {
      instanceId,
      driver: ProviderDriverKind.make("codex"),
      enabled: false,
      installed: true,
      version: null,
      status: "disabled",
      auth: { status: "authenticated" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [{ slug: "gpt-5.4", name: "GPT-5.4", isCustom: false, capabilities: null }],
      slashCommands: [],
      skills: [],
    },
  ]);
  await using _screen = await render(
    <BotPicker
      bots={[leadBot]}
      initialActiveBotId="lead-bot"
      instanceEntries={disabledEntries}
      onBotSelect={onBotSelect}
    />,
  );
  await page.getByRole("button", { name: "Choose model" }).click();
  const unavailable = page.getByRole("option", { name: /Lead/ });
  await expect.element(unavailable).toBeVisible();
  expect(unavailable.element().textContent).toContain("Unavailable");
  expect(unavailable.element().getAttribute("aria-disabled")).toBe("true");
  unavailable.element().dispatchEvent(new MouseEvent("click", { bubbles: true }));
  expect(onBotSelect).not.toHaveBeenCalled();
});

it("locks Bot identity in Home Chat while keeping the effort column interactive", async () => {
  const onBotSelect = vi.fn();
  const onModelSelect = vi.fn();
  const onEffortClick = vi.fn();
  await using _screen = await render(
    <BotPicker
      bots={[leadBot, reviewerBot]}
      initialActiveBotId="lead-bot"
      botLocked
      docked
      onBotSelect={onBotSelect}
      onModelSelect={onModelSelect}
      effortColumn={
        <button type="button" data-effort-level aria-checked="false" onClick={onEffortClick}>
          High effort
        </button>
      }
    />,
  );
  await page.getByRole("button", { name: "Choose model" }).click();
  await expect.element(page.getByTestId("model-picker-bot-locked")).toBeVisible();
  await expect.element(page.getByText(/Home Chat is bound to this Bot/i)).toBeVisible();
  expect(page.getByRole("option", { name: /Reviewer/ }).query()).toBeNull();
  expect(page.getByPlaceholder("Search models...").query()).toBeNull();
  page
    .getByRole("button", { name: "High effort" })
    .element()
    .dispatchEvent(new MouseEvent("click", { bubbles: true }));
  expect(onEffortClick).toHaveBeenCalledTimes(1);
  expect(onBotSelect).not.toHaveBeenCalled();
  expect(onModelSelect).not.toHaveBeenCalled();
});

it("shows a fallback label when a Home Chat's bound Bot was deleted", async () => {
  await using _screen = await render(
    <BotPicker bots={[]} initialActiveBotId="deleted-bot" botLocked lockedBotLabel="Former Bot" />,
  );
  await page.getByRole("button", { name: "Choose model" }).click();
  await expect.element(page.getByTestId("model-picker-bot-locked")).toBeVisible();
  await expect
    .element(page.getByTestId("model-picker-bot-locked").getByText("Former Bot"))
    .toBeVisible();
});
