import type { EnvironmentId } from "@t3tools/contracts";
import { isBotAvatarServerPath } from "@t3tools/shared/botAvatars";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type { HttpClient } from "effect/http";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";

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
): string | null {
  const resolved = resolvePath(httpBaseUrl, relativePath);
  if (resolved === null || !isBotAvatarServerPath(relativePath) || mediaTicket === null) {
    return resolved;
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
  const ticketAtom = Atom.family((environmentId: EnvironmentId) =>
    input.runtime
      .atom((get) => {
        const prepared = Option.getOrNull(get(input.preparedConnectionAtom(environmentId)));
        if (prepared === null || prepared.httpAuthorization === null) return Effect.succeed(null);
        return mintMediaTicket(prepared).pipe(
          Effect.map((ticket) => ({
            ticket: Redacted.value(ticket.ticket),
            expiresAtMillis: DateTime.toEpochMillis(ticket.expiresAt),
          })),
        );
      })
      .pipe(Atom.setIdleTTL(60_000), Atom.withLabel(`bot-avatar-media-ticket:${environmentId}`)),
  );

  const readTicket = Effect.fn("clientRuntime.state.readBotAvatarMediaTicket")(
    function* (environmentId: EnvironmentId) {
      const atom = ticketAtom(environmentId);
      const current = input.registry.get(atom);
      const now = yield* Clock.currentTimeMillis;
      const reusable =
        AsyncResult.isSuccess(current) &&
        current.value !== null &&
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
          Effect.map((ticket) =>
            resolveBotAvatarUrlWithTicket(prepared.httpBaseUrl, relativePath, ticket),
          ),
        ),
      );
    },
  };
}
