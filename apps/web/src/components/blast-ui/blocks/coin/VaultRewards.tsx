"use client";

import { bpsPercent } from "@blast/core/lib/bps.ts";
import type { SocialPresaleDetail } from "@blast/core/web/contracts/presales.ts";
import { Disclosure } from "#web/components/blast-ui/Disclosure.tsx";
import { CollectIcon } from "#web/components/blast-ui/Icons.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { FeeAmounts } from "#web/components/blast-ui/blocks/coin/FeeSummary.tsx";
import type { FeeUnits } from "#web/components/blast-ui/blocks/coin/fee-amount.ts";
import styles from "#web/components/blast-ui/blocks/coin/bonding-coin.module.css";

type Presale = SocialPresaleDetail["presale"];
type Sale = Pick<Presale, "symbol" | "sale_decimals" | "quote_symbol" | "quote_decimals">
  & Partial<Pick<Presale, "sale_token" | "quote_type" | "icon_url">>;
type Vault = Readonly<{ holders: bigint; creator: bigint; rewardsMeme: bigint; rewardsQuote: bigint; ownerMeme: bigint; ownerQuote: bigint }>;

const ZERO = BigInt(0);
/**
 * The rewards planner's rules (apps/workers/src/modules/rewards-planner/planner.ts): a day pays out once
 * its holder share is worth MINIMUM_PAYOUT_USD, or $1 per qualifying holder if that is more, and only
 * holders averaging MINIMUM_HOLDING_USD of the coin over the day qualify.
 */
const PAYOUT_MINIMUM = "$100 or $1/holder";
const HOLDING_FLOOR = "Holders with $10+";

function rewardRecipients(vault: Vault) {
  return {
    holders: vault.holders > ZERO || vault.rewardsMeme > ZERO || vault.rewardsQuote > ZERO,
    creator: vault.creator > ZERO || vault.ownerMeme > ZERO || vault.ownerQuote > ZERO,
  };
}

function saleUnits(sale: Sale): FeeUnits {
  return {
    symbol: sale.symbol.replace(/^\$/, ""), memeDecimals: sale.sale_decimals, coinType: sale.sale_token, iconUrl: sale.icon_url,
    quoteSymbol: sale.quote_symbol, quoteDecimals: sale.quote_decimals, quoteType: sale.quote_type,
  };
}

/** The third read: how a vault pays holders, and a creator's leftover balance when the creator has no share. */
function PayoutRules({ units, vault, leftover, hidden }: Readonly<{ units: FeeUnits; vault: Vault; leftover: boolean; hidden?: boolean }>) {
  return <div className={styles.rewardDetails}><Disclosure title="How payouts work" size="md">
    <dl className={styles.rewardRules}>
      <div><dt>Payouts</dt><dd>Daily, sent automatically</dd></div>
      <div><dt>Who gets paid</dt><dd>{HOLDING_FLOOR}</dd></div>
      <div><dt>Pays out at</dt><dd>{PAYOUT_MINIMUM}</dd></div>
      <div><dt>Blast fee</dt><dd>Taken before the split</dd></div>
      {leftover && <div><dt>Creator</dt><dd><FeeAmounts units={units} meme={vault.ownerMeme} quote={vault.ownerQuote} hidden={hidden} /></dd></div>}
    </dl>
  </Disclosure></div>;
}

/** The first and second reads: what is waiting for holders, and their share of fees beside the title. */
function RewardsCard({ units, vault, holders, creator, hidden }: Readonly<{ units: FeeUnits; vault: Vault; holders: boolean; creator: boolean; hidden?: boolean }>) {
  // A creator with a share of fees is a main row; a creator without one only has a leftover balance.
  const creatorRow = creator && (!holders || vault.creator > ZERO);
  return <section className={styles.creatorFees} data-coin-surface="" aria-label="Pool rewards">
    <div className={styles.creatorTitle}>
      <h2><span><CollectIcon /></span>{holders ? "Holder rewards" : "Creator fees"}</h2>
      {holders && vault.holders > ZERO && <span className={styles.rewardShare}><strong>{bpsPercent(vault.holders)}</strong> of fees</span>}
    </div>
    <dl className={styles.feeSummary}>
      {holders && <div><dt>To pay out</dt><dd><FeeAmounts units={units} meme={vault.rewardsMeme} quote={vault.rewardsQuote} /></dd></div>}
      {creatorRow && <div><dt>{vault.creator > ZERO ? "Creator available" : "Creator balance"}</dt>
        <dd><FeeAmounts units={units} meme={vault.ownerMeme} quote={vault.ownerQuote} hidden={hidden} /></dd></div>}
    </dl>
    {holders && <PayoutRules units={units} vault={vault} leftover={!creatorRow && creator} hidden={hidden} />}
  </section>;
}

/**
 * A presale vault's fee rewards. Read first: what is waiting for holders. Second: their share of
 * fees. Payout rules and a creator's leftover balance sit behind a tap. `hidden`: the creator's amounts, while
 * the viewer may be that creator and hides their balances; what holders are paid is public.
 */
export function VaultRewards({ sale, vault, hidden, pending, retry }: Readonly<{ sale: Sale; vault?: Vault; hidden?: boolean; pending?: boolean; retry?: () => void }>) {
  if (pending) return null;
  if (!vault) return <div className={styles.feeDelay} role="status">Pool rewards unavailable <KitButton variant="text"
    onClick={retry}>Retry</KitButton></div>;
  const { holders, creator } = rewardRecipients(vault);
  if (!holders && !creator) return null;
  return <RewardsCard units={saleUnits(sale)} vault={vault} holders={holders} creator={creator} hidden={hidden} />;
}
