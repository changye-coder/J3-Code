import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

interface FloatingComposerRegistration {
  readonly isCollapsed: () => boolean;
  readonly reveal: () => boolean;
}

const registrationsByThreadKey = new Map<string, Set<FloatingComposerRegistration>>();

export function subscribeFloatingComposerReveal(
  threadKey: string,
  registration: FloatingComposerRegistration,
): () => void {
  let set = registrationsByThreadKey.get(threadKey);
  if (set === undefined) {
    set = new Set();
    registrationsByThreadKey.set(threadKey, set);
  }
  set.add(registration);
  return () => {
    const current = registrationsByThreadKey.get(threadKey);
    if (current === undefined) return;
    current.delete(registration);
    if (current.size === 0) {
      registrationsByThreadKey.delete(threadKey);
    }
  };
}

export function isFloatingComposerCollapsed(threadKey: string): boolean {
  const registrations = registrationsByThreadKey.get(threadKey);
  if (registrations === undefined) return false;
  for (const registration of registrations) {
    if (registration.isCollapsed()) return true;
  }
  return false;
}

/** Expands any mounted floating composer for `threadRef`; returns true if one was collapsed. */
export function requestFloatingComposerReveal(threadRef: ScopedThreadRef): boolean {
  const registrations = registrationsByThreadKey.get(scopedThreadKey(threadRef));
  if (registrations === undefined) return false;
  let revealedFromCollapsed = false;
  for (const registration of registrations) {
    if (registration.reveal()) revealedFromCollapsed = true;
  }
  return revealedFromCollapsed;
}
