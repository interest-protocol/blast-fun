import type { CoinPage } from "@blast/core/modules/launchpad-coin/contracts.ts";
import type { TerminalSlots } from "../LaunchpadTerminal";
import type { CoinActionSlots } from "./CoinExecution";
import { coinIdentity } from "./coin-view";
import { DataState } from "../primitives/DataState";
import { coinScreenSlots, type BrowserMarket, type CoinSlotOptions, type ThesesSlot } from "./CoinSlots";
import { CoinHeader } from "./CoinHeader";
import { CoinOverview } from "./CoinOverview";
import { CoinFees } from "../fees/CoinFees";
import type { FeesSource } from "../fees/fees-client";
import { FeesSection } from "../fees/FeesView";
import { placeholderTerminalSlots } from "../terminal-placeholders";
import { CoinTheses } from "../theses/CoinTheses";

// Keep the full terminal's client references out of the compact coin route.
const READ_ONLY_THESES: ThesesSlot = ({ launchId, symbol }) => (
  <CoinTheses launchId={launchId} symbol={symbol} posting={{ unavailable: "Posting is not configured here." }} />
);

function feesSource(page: CoinPage, market: BrowserMarket | null, quoteLabel?: string): FeesSource | string {
  if (!market) return "this app's blast-infra connection is not configured";
  if (!page.confirmed) return "neither blast-infra nor the node confirms this launch";
  const identity = coinIdentity(page);
  return {
    launchId: page.launchId,
    expected: market.expected,
    units: {
      symbol: identity.symbol,
      memeDecimals: identity.memeDecimals,
      coinType: identity.coinType,
      iconUrl: identity.iconUrl,
      quoteSymbol: quoteLabel ?? identity.quoteSymbol,
      quoteDecimals: identity.quoteDecimals,
      quoteType: identity.quoteType,
    },
  };
}

/**
 * The launch's fees under its overview: the curve's ledger and, after migration, the vault's,
 * which the browser reads through this app's market routes. Without blast-infra or a confirmed
 * launch they are Unavailable, never zero.
 */
function CoinFeesSlot({ page, market, quoteLabel }: Readonly<{ page: CoinPage; market: BrowserMarket | null; quoteLabel?: string }>) {
  const source = feesSource(page, market, quoteLabel);
  if (typeof source !== "string") return <CoinFees source={source} />;
  return (
    <FeesSection launchId={page.launchId}>
      <DataState state={{ status: "unavailable", reason: source }} subject="fees" recovery="">
        {() => null}
      </DataState>
    </FeesSection>
  );
}

export function coinTerminalSlots(
  page: CoinPage,
  actions?: CoinActionSlots,
  market: BrowserMarket | null = null,
  options: CoinSlotOptions = {},
): TerminalSlots {
  const slots = coinScreenSlots(page, actions, market, { ...options, theses: options.theses ?? READ_ONLY_THESES });
  if (options.compact) return slots;
  return {
    ...slots,
    discovery: placeholderTerminalSlots(page.launchId).discovery,
    market: <CoinHeader page={page} expected={market ? market.expected : undefined} />,
    overview: <CoinOverview page={page} fees={<CoinFeesSlot page={page} market={market} quoteLabel={options.quoteLabel} />} />,
  };
}
