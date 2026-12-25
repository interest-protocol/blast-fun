import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { exactDecimal, exactText, multiplyExact } from "@blast/core/lib/exact-amount.ts";
import { READING, type BuyModeCoin, type BuyModeSide } from "#web/components/blast-ui/blocks/home/desktop/buy-mode.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import type { PortfolioSellPct, QuickSellControl } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioSell.tsx";

import type { QuickBuy, QuickPay } from "../app-home-model";
import { payAtoms, rowBuy, rowSell, type RowBuy } from "../phone-home-model";

/** A hold climbs through these: the preset times 1 to 4, then the shares of the balance. */
const BUY_TIMES = ["1", "2", "3", "4"] as const;
const SELL_STEPS: readonly PortfolioSellPct[] = [25, 50, 75, 100];

const ON_ITS_WAY = "Trade on its way";
/** The wallet or the live board is not here yet. The coin says so: a click meant to buy never opens a page. */
const GETTING_READY = "Getting ready";
const nothing = (blocked: string): BuyModeSide => ({ steps: [], covered: 0, blocked, send: () => {} });

function times(amount: string, by: string): string {
  const value = exactDecimal(amount);
  return value ? exactText(multiplyExact(value, exactDecimal(by)!)) : amount;
}

function whyNoBuy({ amount, coin, enough }: RowBuy["pill"], selling: boolean, read: boolean): string | undefined {
  if (selling) return ON_ITS_WAY;
  if (!read) return READING;
  if (!amount) return "Type an amount first";
  // The ⚡ may pay a short buy from another coin. Here the coin says "Buy 2 SUI", so a wallet known to be short is told.
  return enough ? undefined : `Not enough ${coin}`;
}

function whyNoSell(symbol: string, sell: QuickSellControl | undefined, busy: boolean): string | undefined {
  // A press on a sale still settling would only check it, and sell again the moment it is done.
  if (busy || sell?.pending) return ON_ITS_WAY;
  if (sell?.disabled) return sell.disabledReason ?? "Can’t sell this now";
  return sell?.held ? undefined : `You hold no ${symbol}`;
}

/**
 * One coin's two buttons in Buy mode, on the paths its own ⚡ and Sell use (`tap`, `sell.onSell`). `row` is null
 * for a coin the list can only show: it trades nothing and says so, rather than opening under a click meant to buy.
 */
export function buyModeCoin({ key, coinType, symbol, logo, href, wallet, row, quick, nowMs, trading, balances, buying, sell, tap }: Readonly<{
  key: string;
  coinType: string;
  symbol: string;
  logo?: string | null;
  href: string;
  /** The wallet that signs, "" while it is not known. */
  wallet: string;
  row: AppHomeCoin | null;
  quick: QuickBuy;
  nowMs: number;
  trading: boolean;
  balances: Readonly<Record<QuickPay, string>> | null;
  buying: boolean;
  sell: QuickSellControl | undefined;
  tap: (buy: RowBuy) => void;
}>): BuyModeCoin {
  const buyOf = (by: string) => row && rowBuy(row, by === "1" ? quick : { ...quick, amount: times(quick.amount, by) }, nowMs, trading, balances);
  const first = buyOf("1");
  // A coin is not held only once a finished read says so: `held` is also false while the wallet is still being read.
  const readAt = sell?.readAt;
  const held = readAt === undefined ? null : Boolean(sell?.held);
  const coin = { key, coinType: coinKey(coinType) ?? coinType, symbol, logo, held, readAt: readAt ?? 0, href, wallet, terms: [wallet, quick.slippageBps, sell?.slippagePct].join(), buying, setting: { buy: `${quick.amount} ${quick.pay}`, sell: sell?.out ?? "" } };
  if (!first) return { ...coin, buy: nothing("Can’t trade this coin here"), sell: nothing("Can’t trade this coin here") };
  if (!wallet) return { ...coin, buy: nothing(GETTING_READY), sell: nothing(GETTING_READY) };
  const selling = Boolean(sell?.busy);
  // A sale still raising opens its own sheet, where the amount is typed; there is nothing to climb.
  const join = first.route === "join";
  const buys = join ? [first] : BUY_TIMES.map((by) => buyOf(by) ?? first);
  return {
    ...coin,
    buy: {
      steps: join ? ["Join presale"] : buys.map(({ pill }) => `Buy ${pill.amount} ${pill.coin}`),
      covered: buys.filter(({ pill }) => pill.enough).length,
      pays: join || !balances ? undefined : { coin: first.pill.coin, held: BigInt(balances[first.pay]), steps: buys.map(({ amount, pay }) => payAtoms(amount, pay) ?? 0n) },
      blocked: whyNoBuy(first.pill, selling, balances !== null),
      send: (step) => { const buy = buys[step]; if (buy) tap(buy); },
    },
    sell: rowSell(first) ? {
      steps: SELL_STEPS.map((pct) => `Sell ${pct}%`),
      into: sell?.out,
      covered: SELL_STEPS.length,
      blocked: whyNoSell(symbol, sell, buying || selling),
      send: (step) => { const pct = SELL_STEPS[step]; if (pct) sell?.onSell(pct); },
    } : nothing("Nothing to sell yet"),
  };
}
