"use client";

import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { AmountPresets } from "#web/components/blast-ui/blocks/coin/AmountPresets.tsx";
import { CoinTradeCard, TradeBalance } from "#web/components/blast-ui/blocks/coin/CoinTradeCard.tsx";
import { quoteRows } from "#web/components/blast-ui/blocks/coin/quote-rows.tsx";
import { TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { TicketForm } from "#web/components/blast-ui/blocks/coin/TicketForm.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { OrderModeTabs } from "#web/components/launchpad/trade/orders/OrderModeTabs.tsx";
import styles from "./coins.module.css";

const NOTHING = { minimum: null, blastFee: null, network: null, rate: null, slippage: null, route: null };
/** One side before its coin is known: no amount yet, as the card opens. */
const SIDE = { symbol: null, value: "0", muted: true, balance: <TradeBalance pending />, usd: null, coin: <span className={styles.loadingChip}><SkeletonText>COIN ▾</SkeletonText></span> } as const;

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
        <div role="tabpanel"><TicketForm aria-label="Buy" side="buy" waiting {...quoteRows({ facts: NOTHING })} action={{ verb: "Buy", waiting: true, onPress() {} }}
          fees={null} pay={{ ...SIDE, coinType: null, amount: <TextField line placeholder="0" readOnly value="" />, label: "You pay", presets: <AmountPresets disabled /> }} get={{ ...SIDE, label: "You get" }} /></div>
      </CoinTradeCard>
    </div>
  </div>;
}
