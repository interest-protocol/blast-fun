import { useCallback, useSyncExternalStore } from "react";
import { notifyManager, type QueryKey, type QueryState } from "@tanstack/react-query";
import { useAppQueryClient } from "./provider.tsx";

/**
 * What another component's read of `queryKey` holds now, which this never starts. `pick` answers a plain value, or an
 * object the read itself holds: a new object on every call renders forever.
 *
 * It looks at the cache and is no `useQuery` with `skipToken`: that puts its own options on the shared query, which have
 * no way to read, and the reader's retry of a failed read would end on them.
 */
export function useSharedRead<Data, Picked>(queryKey: QueryKey, pick: (state: QueryState<Data> | undefined) => Picked): Picked {
  const client = useAppQueryClient();
  const subscribe = useCallback((changed: () => void) => client.getQueryCache().subscribe(notifyManager.batchCalls(changed)), [client]);
  const read = () => pick(client.getQueryState<Data>(queryKey));
  return useSyncExternalStore(subscribe, read, read);
}
