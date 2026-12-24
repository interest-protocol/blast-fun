import { CoinAmount, TradeFill } from "#web/components/blast-ui/CoinAmount.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";

import { completedTradeAmounts, routedPaymentText, type CompletedTrade } from "./completed-trade";
import type { Curve } from "./curve-read";

/** What a curve trade filled; a Buy paid from another coin says both sides of its payment: `Bought 120 FROG · Paid 25 SUI → 50 USDC`. */
export function CurveTradeFill({ trade, curve, iconUrl }: Readonly<{ trade: CompletedTrade; curve: Curve; iconUrl?: string | null }>) {
  const amounts = completedTradeAmounts(trade, curve.decimals, curve.quote.decimals);
  const { amountsHidden } = useShellPrefs();
  const first = { amount: amounts.meme, symbol: curve.symbol, coinType: curve.launch.memeType, iconUrl };
  if (trade.kind === "Bought" && trade.paid) return <>Bought <CoinAmount {...first} own />{!amountsHidden && <> · Paid {routedPaymentText(trade.paid, curve.quote)}</>}</>;
  return <TradeFill verb={trade.kind} first={first} second={{ ...curve.quote, amount: amounts.quote }} />;
}
