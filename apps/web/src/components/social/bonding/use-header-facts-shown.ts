import { useNarrowCoin } from "#web/components/blast-ui/blocks/coin/CoinTerminal.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";

/** A coin page with a chart carries the day's volume, the holders and the high in its header. A tablet has no room there and keeps them in the row. */
export function useHeaderFactsShown(chart: unknown): boolean {
  const narrow = useNarrowCoin();
  const phone = usePhoneLayout();
  return !!chart && (phone || !narrow);
}
