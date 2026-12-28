import { describe, expect, it } from "vite-plus/test";

import { filterSettingsSections } from "./settings-search";

const SECTIONS = [
  { rows: [{ id: "usage", label: "Usage" }] },
  {
    title: "Connections",
    rows: [
      { id: "account", label: "T3 Account" },
      { id: "SettingsEnvironments", label: "Environments" },
    ],
  },
  {
    title: "Interface",
    rows: [
      { id: "SettingsAppearance", label: "Appearance" },
      { id: "SettingsFollowUp", label: "Chat" },
      { id: "SettingsKeyboard", label: "Keyboard" },
      { id: "SettingsVoice", label: "Voice" },
    ],
  },
  { title: "Code", rows: [{ id: "SettingsProjectOverview", label: "Projects" }] },
  {
    title: "Server settings",
    rows: [
      { id: "SettingsProviderAccounts", label: "Provider accounts" },
      { id: "SettingsEnvironmentSourceControl", label: "Source control & issues" },
    ],
  },
];

function visible(query: string) {
  return filterSettingsSections(SECTIONS, query).map((section) => [
    section.title ?? null,
    section.rows.map((row) => row.label),
  ]);
}

describe("filterSettingsSections", () => {
  it.each([
    {
      query: "",
      expected: SECTIONS.map((section) => [
        section.title ?? null,
        section.rows.map((row) => row.label),
      ]),
    },
    { query: "appear", expected: [["Interface", ["Appearance"]]] },
    { query: "dark mode", expected: [["Interface", ["Appearance"]]] },
    { query: "vibration", expected: [["Interface", ["Chat"]]] },
    { query: "haptics", expected: [["Interface", ["Chat"]]] },
    { query: "opening threads", expected: [["Interface", ["Chat"]]] },
    { query: "read aloud", expected: [["Interface", ["Voice"]]] },
    {
      query: "server settings",
      expected: [["Server settings", ["Provider accounts", "Source control & issues"]]],
    },
  ])("$query", ({ query, expected }) => {
    expect(visible(query)).toEqual(expected);
  });
});

describe("filterSettingsSections Bot settings", () => {
  const botSections = [
    {
      title: "Server settings",
      rows: [
        { id: "SettingsCollaboration", label: "Collaboration" },
        { id: "SettingsLabs", label: "Labs" },
      ],
    },
  ];

  const labelsFor = (
    query: string,
    options: { readonly botModeEnabled?: boolean; readonly botModeSupported?: boolean },
  ) =>
    filterSettingsSections(botSections, query, undefined, options).flatMap((section) =>
      section.rows.map((row) => row.label),
    );

  it("finds Bot management and shared memory keywords when Bot mode is on", () => {
    const enabled = { botModeEnabled: true, botModeSupported: true };
    expect(labelsFor("bot management", enabled)).toContain("Collaboration");
    expect(labelsFor("project shared memory", enabled)).toContain("Collaboration");
    expect(labelsFor("ai teammates", enabled)).toContain("Collaboration");
    expect(labelsFor("bot mode", enabled)).toContain("Collaboration");
    expect(labelsFor("bot mode", enabled)).not.toContain("Labs");
  });

  it("hides Collaboration Bot management keywords when Bot mode is off", () => {
    const disabled = { botModeEnabled: false, botModeSupported: true };
    expect(labelsFor("bot management", disabled)).not.toContain("Collaboration");
    expect(labelsFor("project shared memory", disabled)).not.toContain("Collaboration");
    expect(labelsFor("soul", disabled)).not.toContain("Collaboration");
    // The Collaboration Bot mode switch itself stays searchable on supported environments.
    expect(labelsFor("bot mode", disabled)).toContain("Collaboration");
    expect(labelsFor("ai teammates", disabled)).toContain("Collaboration");
    expect(labelsFor("bot mode", disabled)).not.toContain("Labs");
    expect(labelsFor("bot mode", { botModeEnabled: false, botModeSupported: false })).toEqual([]);
  });
});
