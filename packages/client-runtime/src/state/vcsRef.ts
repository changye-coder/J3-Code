import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  VcsListRefsInput,
  VcsListRefsResult,
  VcsRef as ContractVcsRef,
} from "@t3tools/contracts/git";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

export interface VcsRefTarget {
  readonly environmentId: EnvironmentId | null;
  readonly cwd: string | null;
  readonly query?: string | null;
}

export type VcsRef = ContractVcsRef;

export function createBranchRefAtomFamily<E>(
  listRefs: (target: {
    environmentId: EnvironmentId;
    input: VcsListRefsInput;
  }) => Atom.Atom<AsyncResult.AsyncResult<VcsListRefsResult, E>>,
) {
  return Atom.family((key: string | null) =>
    Atom.make((get): VcsRef | null => {
      if (key === null) return null;
      const [environmentId, cwd, refName] = JSON.parse(key) as [EnvironmentId, string, string];
      let cursor = 0;
      // An exact name may be on a later page of the substring matches, especially when folded.
      while (true) {
        const result = AsyncResult.getOrElse(
          get(
            listRefs({
              environmentId,
              input: {
                cwd,
                query: refName,
                groupSubagentWorktrees: true,
                ...(cursor > 0 ? { cursor } : {}),
              },
            }),
          ),
          () => null,
        );
        if (result === null) return null;
        const match = result.refs.find((ref) => ref.name === refName);
        if (match) return match;
        if (result.nextCursor === null || result.nextCursor <= cursor) return null;
        cursor = result.nextCursor;
      }
    }),
  );
}

export function mergeBranchRefPages(pages: ReadonlyArray<VcsListRefsResult>) {
  const refs = new Map<string, VcsRef>();
  for (const page of pages) {
    for (const ref of page.refs) {
      const previous = refs.get(ref.name);
      // Older servers can return both refs for a short name that checks out the local branch.
      if (!ref.isRemote || previous === undefined || previous.isRemote) {
        refs.set(ref.name, ref);
      }
    }
  }
  return [...refs.values()];
}
