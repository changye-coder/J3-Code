import { formatClientDisplayLabel } from "@t3tools/client-runtime/connection";
import { describe, expect, it } from "vite-plus/test";
import {
  connectDeviceName,
  describeConnectDeviceClient,
  isServerNetworkAccessible,
  resolveCurrentOriginPairingUrl,
  selectQrEndpointOption,
  togglePairingScopeSelection,
} from "./ConnectionsSettings.logic";

describe("togglePairingScopeSelection", () => {
  it.each([
    {
      label: "adds terminal:read when terminal:operate is selected",
      current: ["orchestration:read"],
      scope: "terminal:operate",
      checked: true,
      expected: ["orchestration:read", "terminal:operate", "terminal:read"],
    },
    {
      label: "drops terminal:operate when terminal:read is cleared",
      current: ["terminal:read", "terminal:operate", "relay:read"],
      scope: "terminal:read",
      checked: false,
      expected: ["relay:read"],
    },
    {
      label: "toggles unrelated scopes on their own",
      current: ["terminal:read"],
      scope: "filesystem:read",
      checked: true,
      expected: ["terminal:read", "filesystem:read"],
    },
  ] as const)("$label", ({ current, scope, checked, expected }) => {
    expect(togglePairingScopeSelection(current, scope, checked)).toEqual(expected);
  });
});

describe("resolveCurrentOriginPairingUrl", () => {
  it.each([
    ["t3code://app/settings/connections", null],
    ["http://127.0.0.1:3774/settings", null],
    ["https://host.example.ts.net/settings", "https://host.example.ts.net/pair#token=abc"],
  ])("from %s", (href, expected) => {
    expect(resolveCurrentOriginPairingUrl("abc", href)).toBe(expected);
  });
});

describe("selectQrEndpointOption", () => {
  const options = [
    {
      id: "desktop-loopback:4780",
      preferenceKey: "desktop-core:loopback:http",
      qrShareable: false,
    },
    {
      id: "tailscale-ip:http://100.84.12.7:4780",
      preferenceKey: "tailscale:ip:http",
      qrShareable: true,
    },
    {
      id: "tailscale-ip:http://100.84.12.8:4780",
      preferenceKey: "tailscale:ip:http",
      qrShareable: true,
    },
    {
      id: "desktop-lan:http://192.168.1.42:4780",
      preferenceKey: "desktop-core:lan:http",
      qrShareable: true,
    },
  ];

  it("skips non-QR-shareable options in the fallback so the panel never opens on loopback", () => {
    expect(selectQrEndpointOption(options, "tailscale-ip:gone", "nope")?.id).toBe(
      "tailscale-ip:http://100.84.12.7:4780",
    );
  });
});

describe("isServerNetworkAccessible", () => {
  const served = [{ kind: "tailnet", httpBaseUrl: "https://host.example.ts.net:8443/" }] as const;
  it.each([
    { authPolicy: "remote-reachable", directEndpoints: undefined, expected: true },
    { authPolicy: "loopback-browser", directEndpoints: undefined, expected: false },
    { authPolicy: "loopback-browser", directEndpoints: served, expected: true },
  ] as const)("$authPolicy with $directEndpoints.length endpoints", (row) => {
    expect(isServerNetworkAccessible(row)).toBe(row.expected);
  });
});

describe("formatClientDisplayLabel", () => {
  it.each([
    ["T3 Code Desktop", "J3 Code Desktop"],
    ["T3 Code Web", "J3 Code Web"],
    ["T3 Code Mobile", "J3 Code Mobile"],
    ["T3 Code Nitro", "J3 Code Nitro"],
    ["T3 Code client", "J3 Code client"],
    ["T3 Code link", "J3 Code link"],
    ["T3 Code · Laptop", "J3 Code · Laptop"],
    ["Living room iPad", "Living room iPad"],
    ["constructor", "constructor"],
    ["My T3 Code Laptop", "My T3 Code Laptop"],
    ["T3 Code Desktop (Work)", "T3 Code Desktop (Work)"],
    ["T3 Connect", "T3 Connect"],
    ["", undefined],
    [undefined, undefined],
  ] as const)("maps %j to %j", (input, expected) => {
    expect(formatClientDisplayLabel(input)).toBe(expected);
  });

  it("applies legacy default label normalization to connect device helpers", () => {
    expect(connectDeviceName({ client: { deviceType: "desktop", label: "T3 Code Desktop" } })).toBe(
      "J3 Code Desktop",
    );
    expect(
      describeConnectDeviceClient({
        client: { deviceType: "desktop", label: "T3 Code Desktop", os: "Windows" },
      }),
    ).toBe("J3 Code Desktop · Windows");
    expect(
      describeConnectDeviceClient({
        client: { deviceType: "tablet", label: "Living room iPad", os: "iOS" },
      }),
    ).toBe("Living room iPad · iOS");
  });
});
