import { useMemo } from "react";
import { useCommitMinute } from "#web/components/social/commit/commit-clock.ts";
import { useSuiNames } from "#web/components/social/bonding/use-sui-names.ts";

/**
 * A nameless trader's own `.sui` name, once the trade is a minute old. A busy coin's rows have left the screen by then,
 * so Sui is not asked for every trade that passes.
 */
export function useSettledSuiName(wallet: string | null, timestampMs: number, wanted: boolean): string | null {
  const settled = useCommitMinute() - timestampMs > 60_000;
  const asked = useMemo(() => wanted && settled && wallet ? [wallet] : [], [wanted, settled, wallet]);
  return useSuiNames(asked).get(asked[0] ?? "") ?? null;
}
