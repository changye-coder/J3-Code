import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";

import type { PreparedConnection } from "../connection/model.ts";
import { createBotAvatarUrlReader, resolveBotAvatarUrlWithTicket } from "./botAvatarUrl.ts";

describe("resolveBotAvatarUrlWithTicket", () => {
  const path = `/api/bot-avatars/${"a".repeat(64)}.webp`;

  it("resolves server Bot avatar paths against the owning environment origin with a media ticket", () => {
    expect(resolveBotAvatarUrlWithTicket("https://remote.example.test", path, "ticket-1")).toBe(
      `https://remote.example.test${path}?wsTicket=ticket-1`,
    );
  });

  it("keeps the bare resolved URL without a ticket and leaves data URLs untouched", () => {
    expect(resolveBotAvatarUrlWithTicket("http://127.0.0.1:3773", path, null)).toBe(
      `http://127.0.0.1:3773${path}`,
    );
    const dataUrl = "data:image/webp;base64,aGVsbG8=";
    expect(resolveBotAvatarUrlWithTicket("http://127.0.0.1:3773", dataUrl, "ticket")).toBe(dataUrl);
  });
});

describe("createBotAvatarUrlReader", () => {
  const path = `/api/bot-avatars/${"b".repeat(64)}.webp`;
  const environmentId = EnvironmentId.make("environment-a");
  const prepared = (httpBaseUrl: string): PreparedConnection =>
    ({
      environmentId,
      label: "Test",
      httpBaseUrl,
      socketUrl: httpBaseUrl.replace(/^http/, "ws"),
      httpAuthorization: null,
      target: { kind: "local" },
    }) as unknown as PreparedConnection;

  it("retries from cold start and resolves against the current failover host", async () => {
    const atoms = Atom.family((_environmentId: EnvironmentId) =>
      Atom.make<Option.Option<PreparedConnection>>(Option.none()).pipe(Atom.keepAlive),
    );
    const registry = AtomRegistry.make();
    const reader = createBotAvatarUrlReader({
      runtime: Atom.runtime(Layer.empty) as never,
      registry,
      preparedConnectionAtom: atoms,
    });

    expect(await reader.resolveBotAvatarUrl(environmentId, path)).toBeNull();
    registry.set(atoms(environmentId), Option.some(prepared("https://host-a.test")));
    expect(await reader.resolveBotAvatarUrl(environmentId, path)).toBe(
      `https://host-a.test${path}`,
    );
    registry.set(atoms(environmentId), Option.some(prepared("https://host-b.test")));
    expect(await reader.resolveBotAvatarUrl(environmentId, path)).toBe(
      `https://host-b.test${path}`,
    );
  });

  it("invalidates a cached media ticket and mints a fresh one on retry", async () => {
    let ticketCalls = 0;
    const httpClient = HttpClient.make((request) =>
      Effect.sync(() => {
        ticketCalls += 1;
        return HttpClientResponse.fromWeb(
          request,
          Response.json({
            ticket: `ticket-${ticketCalls}`,
            expiresAt: "2100-01-01T00:00:00.000Z",
          }),
        );
      }),
    );
    const atoms = Atom.family((_environmentId: EnvironmentId) =>
      Atom.make<Option.Option<PreparedConnection>>(Option.none()).pipe(Atom.keepAlive),
    );
    const registry = AtomRegistry.make();
    registry.set(
      atoms(environmentId),
      Option.some({
        ...prepared("https://host-a.test"),
        httpAuthorization: { _tag: "Bearer", token: "token" },
      } as PreparedConnection),
    );
    const reader = createBotAvatarUrlReader({
      runtime: Atom.runtime(Layer.succeed(HttpClient.HttpClient, httpClient)) as never,
      registry,
      preparedConnectionAtom: atoms,
    });

    const first = await reader.resolveBotAvatarUrl(environmentId, path);
    expect(first).toBe(`https://host-a.test${path}?wsTicket=ticket-1`);
    expect(await reader.resolveBotAvatarUrl(environmentId, path)).toBe(first);
    expect(ticketCalls).toBe(1);

    reader.invalidateBotAvatarTicket(environmentId);
    expect(await reader.resolveBotAvatarUrl(environmentId, path)).toBe(
      `https://host-a.test${path}?wsTicket=ticket-2`,
    );
    expect(ticketCalls).toBe(2);
  });
});

describe("resolveBotAvatarUrlWithTicket authentication", () => {
  const path = `/api/bot-avatars/${"c".repeat(64)}.webp`;

  it("returns null instead of a bare URL when auth requires a ticket that could not be minted", () => {
    expect(
      resolveBotAvatarUrlWithTicket("https://remote.example.test", path, null, true),
    ).toBeNull();
  });

  it("still resolves open local paths without a ticket", () => {
    expect(resolveBotAvatarUrlWithTicket("http://127.0.0.1:3773", path, null, false)).toBe(
      `http://127.0.0.1:3773${path}`,
    );
  });
});
