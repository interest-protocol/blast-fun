import { queryOptions } from "@tanstack/react-query";
import { queryKeys } from "#web/lib/query/keys.ts";
import { interval } from "./feed";

// Reverse-only wallet menu results cannot stand in for forward verification.
export function confirmedNameQuery(wallet: string) {
  return queryOptions({
    queryKey: [...queryKeys.suiName(wallet), "confirmed"],
    queryFn: async () => {
      const { confirmedName } = await import("./names");
      return confirmedName(wallet);
    },
    staleTime: interval,
    retry: false,
    refetchOnWindowFocus: true,
    refetchOnReconnect: false,
    refetchInterval: false,
  });
}
