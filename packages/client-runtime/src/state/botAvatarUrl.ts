import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { isBotAvatarServerPath } from "@t3tools/shared/botAvatars";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as HttpClient from "effect/http/HttpClient";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import type { PreparedConnection } from "../connection/model.ts";
import { mintMediaTicket } from "./deviceHubAccess.ts";

const TICKET_REFRESH_MARGIN_MS = 30_000;
const TICKET_TIMEOUT = "8 seconds";

function resolvePath(httpBaseUrl: string, relativePath: string): string | null {
  try {
    return new URL(relativePath, httpBaseUrl).toString();
  } catch {
    return null;
  }
}

/** Resolves a Bot custom-avatar source to an authenticated URL for `<img>` / native `Image`. */
export function resolveBotAvatarUrlWithTicket(
  httpBaseUrl: string,
  relativePath: string,
  mediaTicket: string | null,
  ticketRequired = false,
): string | null {
  const resolved = resolvePath(httpBaseUrl, relativePath);
  if (resolved === null || !isBotAvatarServerPath(relativePath)) {
    return resolved;
  }
  if (mediaTicket === null) {
    return ticketRequired ? null : resolved;
  }
  try {
    const url = new URL(resolved);
    url.searchParams.set("wsTicket", mediaTicket);
    return url.toString();
  } catch {
    return resolved;
  }
}

export function createBotAvatarUrlReader<R, E>(input: {
  readonly runtime: Atom.AtomRuntime<HttpClient.HttpClient | R, E>;
  readonly registry: AtomRegistry.AtomRegistry;
  readonly preparedConnectionAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<Option.Option<PreparedConnection>>;
}) {
  const ticketInvalidationAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make(0).pipe(Atom.withLabel(`bot-avatar-media-ticket-invalidation:${environmentId}`)),
  );
  const ticketAtom = Atom.family((environmentId: EnvironmentId) =>
    input.runtime
      .atom((get) => {
        const invalidation = get(ticketInvalidationAtom(environmentId));
        const prepared = Option.getOrNull(get(input.preparedConnectionAtom(environmentId)));
        if (prepared === null || prepared.httpAuthorization === null) return Effect.succeed(null);
        return mintMediaTicket(prepared).pipe(
          Effect.map((ticket) => ({
            ticket: Redacted.value(ticket.ticket),
            expiresAtMillis: DateTime.toEpochMillis(ticket.expiresAt),
            invalidation,
          })),
        );
      })
      .pipe(Atom.setIdleTTL(60_000), Atom.withLabel(`bot-avatar-media-ticket:${environmentId}`)),
  );

  const readTicket = Effect.fn("clientRuntime.state.readBotAvatarMediaTicket")(
    function* (environmentId: EnvironmentId) {
      const atom = ticketAtom(environmentId);
      const current = input.registry.get(atom);
      const invalidation = input.registry.get(ticketInvalidationAtom(environmentId));
      const now = yield* Clock.currentTimeMillis;
      const reusable =
        AsyncResult.isSuccess(current) &&
        current.value !== null &&
        current.value.invalidation === invalidation &&
        current.value.expiresAtMillis - now > TICKET_REFRESH_MARGIN_MS;
      if (!reusable && !current.waiting) input.registry.refresh(atom);
      const access = yield* AtomRegistry.getResult(input.registry, atom, {
        suspendOnWaiting: true,
      });
      return access?.ticket ?? null;
    },
    Effect.timeout(TICKET_TIMEOUT),
    Effect.orElseSucceed(() => null),
  );

  return {
    /** Drops the cached media ticket so the next resolution mints a fresh one. */
    invalidateBotAvatarTicket(environmentId: EnvironmentId): void {
      const invalidation = ticketInvalidationAtom(environmentId);
      input.registry.set(invalidation, input.registry.get(invalidation) + 1);
      const ticket = ticketAtom(environmentId);
      if (!input.registry.get(ticket).waiting) input.registry.refresh(ticket);
    },
    resolveBotAvatarUrl(
      environmentId: EnvironmentId,
      relativePath: string,
    ): Promise<string | null> {
      const prepared = Option.getOrNull(
        input.registry.get(input.preparedConnectionAtom(environmentId)),
      );
      if (prepared === null) return Promise.resolve(null);
      if (!isBotAvatarServerPath(relativePath) || prepared.httpAuthorization === null) {
        return Promise.resolve(resolvePath(prepared.httpBaseUrl, relativePath));
      }
      return Effect.runPromise(
        readTicket(environmentId).pipe(
          Effect.map((ticket) => {
            // Failover may have replaced the route while the ticket was minted.
            const current = Option.getOrNull(
              input.registry.get(input.preparedConnectionAtom(environmentId)),
            );
            if (current === null) return null;
            if (current.httpAuthorization === null) {
              return resolvePath(current.httpBaseUrl, relativePath);
            }
            return resolveBotAvatarUrlWithTicket(current.httpBaseUrl, relativePath, ticket, true);
          }),
        ),
      );
    },
  };
}
