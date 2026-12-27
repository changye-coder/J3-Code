import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { isBotAvatarServerPath } from "@t3tools/shared/botAvatars";
import { useEffect, useRef, useState } from "react";

import { botAvatarUrlReader } from "../state/botAvatarUrl";
import { usePreparedConnection } from "../state/session";

export interface BotAvatarUrlResolution {
  readonly url: string | null;
  /** Invalidates the cached media ticket and resolves once more. */
  readonly retry: () => Promise<string | null>;
  /** Changes when the raw source, connection readiness, or retry state resets. */
  readonly sourceKey: string | null;
  readonly attempt: number;
  readonly retryable: boolean;
}

/** Resolves server-stored Bot avatar paths against the owning environment, with a media ticket when needed. */
export function useBotAvatarUrl(
  environmentId: EnvironmentId | null | undefined,
  rawUrl: string | null | undefined,
): BotAvatarUrlResolution {
  const url = rawUrl?.trim() || null;
  const environment = environmentId ?? null;
  const serverPath = url !== null && isBotAvatarServerPath(url);
  const key = serverPath && environment !== null && url !== null ? `${environment}:${url}` : null;
  const preparedConnection = usePreparedConnection(serverPath ? environment : null);
  const preparedKey =
    preparedConnection._tag === "Some"
      ? `${preparedConnection.value.httpBaseUrl}:${preparedConnection.value.httpAuthorization === null ? "open" : "auth"}`
      : null;
  const resolutionKey = key !== null && preparedKey !== null ? `${key}|${preparedKey}` : null;
  const baseSourceKey =
    url === null
      ? null
      : serverPath && environment !== null
        ? resolutionKey
        : `${environment ?? "raw"}:${url}`;
  const [trackedSource, setTrackedSource] = useState<{
    readonly base: string | null;
    readonly epoch: number;
  }>(() => ({ base: baseSourceKey, epoch: 0 }));
  const tracked =
    trackedSource.base === baseSourceKey
      ? trackedSource
      : { base: baseSourceKey, epoch: trackedSource.epoch + 1 };
  if (tracked !== trackedSource) setTrackedSource(tracked);
  const sourceKey = baseSourceKey === null ? null : `${tracked.epoch}:${baseSourceKey}`;
  const [resolved, setResolved] = useState<{
    readonly sourceKey: string;
    readonly url: string | null;
    readonly attempt: number;
  } | null>(null);
  const requestSeq = useRef(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resolves an authenticated media URL for the owning environment
  useEffect(() => {
    if (!serverPath || sourceKey === null || environment === null || url === null) return;
    let cancelled = false;
    const seq = ++requestSeq.current;
    void botAvatarUrlReader.resolveBotAvatarUrl(environment, url).then((next) => {
      if (!cancelled && requestSeq.current === seq) {
        setResolved({ sourceKey, url: next, attempt: 0 });
      }
    });
    return () => {
      cancelled = true;
      requestSeq.current += 1;
    };
  }, [environment, serverPath, sourceKey, url]);
  const retry = (): Promise<string | null> => {
    if (sourceKey === null || !serverPath || environment === null || url === null) {
      return Promise.resolve(null);
    }
    const seq = ++requestSeq.current;
    botAvatarUrlReader.invalidateBotAvatarTicket(environment);
    return botAvatarUrlReader
      .resolveBotAvatarUrl(environment, url)
      .then((next) => {
        if (requestSeq.current === seq) {
          setResolved((current) => ({
            sourceKey,
            url: next,
            attempt: current?.sourceKey === sourceKey ? current.attempt + 1 : 1,
          }));
        }
        return next;
      })
      .catch(() => null);
  };
  const current = sourceKey !== null && resolved?.sourceKey === sourceKey ? resolved : null;
  const resolvedUrl =
    url === null ? null : !serverPath || environment === null ? url : (current?.url ?? null);
  return {
    url: resolvedUrl,
    retry,
    sourceKey,
    attempt: current?.attempt ?? 0,
    retryable: serverPath && environment !== null,
  };
}
