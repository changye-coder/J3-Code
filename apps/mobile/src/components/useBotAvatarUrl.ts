import type { EnvironmentId } from "@t3tools/contracts";
import { isBotAvatarServerPath } from "@t3tools/shared/botAvatars";
import { useEffect, useState } from "react";

import { botAvatarUrlReader } from "../state/botAvatarUrl";

/** Resolves server-stored Bot avatar paths against the owning environment, with a media ticket when needed. */
export function useBotAvatarUrl(
  environmentId: EnvironmentId | null | undefined,
  rawUrl: string | null | undefined,
): string | null {
  const url = rawUrl?.trim() || null;
  const environment = environmentId ?? null;
  const serverPath = url !== null && isBotAvatarServerPath(url);
  const key = serverPath && environment !== null && url !== null ? `${environment}:${url}` : null;
  const [resolved, setResolved] = useState<{
    readonly key: string;
    readonly url: string | null;
  } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resolves an authenticated media URL for the owning environment
  useEffect(() => {
    if (key === null || environment === null || url === null) return;
    let cancelled = false;
    void botAvatarUrlReader.resolveBotAvatarUrl(environment, url).then((next) => {
      if (!cancelled) setResolved({ key, url: next });
    });
    return () => {
      cancelled = true;
    };
  }, [environment, key, url]);
  if (url === null) return null;
  if (!serverPath || environment === null) return url;
  return resolved?.key === key ? resolved.url : null;
}
