import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";

type RevealListener = () => void;

const listenersByThreadKey = new Map<string, Set<RevealListener>>();

export function subscribeFloatingComposerReveal(
  threadKey: string,
  listener: RevealListener,
): () => void {
  let set = listenersByThreadKey.get(threadKey);
  if (set === undefined) {
    set = new Set();
    listenersByThreadKey.set(threadKey, set);
  }
  set.add(listener);
  return () => {
    const current = listenersByThreadKey.get(threadKey);
    if (current === undefined) return;
    current.delete(listener);
    if (current.size === 0) {
      listenersByThreadKey.delete(threadKey);
    }
  };
}

export function requestFloatingComposerReveal(threadRef: ScopedThreadRef): void {
  const listeners = listenersByThreadKey.get(scopedThreadKey(threadRef));
  if (listeners === undefined) return;
  for (const listener of listeners) {
    listener();
  }
}
