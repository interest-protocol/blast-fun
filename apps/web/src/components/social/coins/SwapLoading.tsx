"use client";

import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { AmountPresets } from "#web/components/blast-ui/blocks/coin/AmountPresets.tsx";
import { CoinTradeCard, TradeBalance, TradeDock, TradePair, TradePanel } from "#web/components/blast-ui/blocks/coin/CoinTradeCard.tsx";
import { quoteRows } from "#web/components/blast-ui/blocks/coin/quote-rows.tsx";
import { TransactionForm } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { OrderModeTabs } from "#web/components/launchpad/trade/orders/OrderModeTabs.tsx";
import styles from "./coins.module.css";

const NOTHING = { minimum: null, blastFee: null, network: null, rate: null, slippage: null, route: null };
/** One side before its coin is known: no amount yet, as the card opens. */
const SIDE = { kind: "receive", value: "0", muted: true, balance: <TradeBalance pending />, usd: null, coin: <span className={styles.loadingChip}><SkeletonText>COIN ▾</SkeletonText></span> } as const;

/**
 * A coin's trade card before it loads (MA-8): the card's own parts at their final size, so nothing moves
 * when it arrives, and the placeholders show only after 300 ms. Assistive technology hears the
 * operation's name; nothing reads it on screen.
 */
export function SwapLoading() {
  const phone = usePhoneLayout();
  return <div aria-busy="true" aria-label="Loading trading form" className={styles.swapLoading} role="status">
    <div aria-hidden="true" inert>
      <CoinTradeCard id="loading" modes={<OrderModeTabs mode="market" onMode={() => undefined} />} onSide={() => undefined} side="buy" data-trade-dock={phone || undefined}>
        <div role="tabpanel"><TransactionForm aria-label="Buy" waiting {...quoteRows({ facts: NOTHING })} action={{ verb: "Buy", waiting: true, onPress() {} }}
          dock={(end) => <TradeDock docked={phone}>{end}</TradeDock>}
          inputs={<TradePair>
            <TradePanel {...SIDE} label="You pay" presets={<AmountPresets disabled />} />
            <TradePanel {...SIDE} label="You get" />
          </TradePair>} /></div>
      </CoinTradeCard>
    </div>
  </div>;
}
