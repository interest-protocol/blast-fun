"use client";

import { bpsPercent } from "@blast/core/lib/bps.ts";
import { atomsGrouped, HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import type { SocialPresaleDetail } from "@blast/core/web/contracts/presales.ts";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { InspectValue } from "#web/components/blast-ui/InspectValue.tsx";
import { CreatorIcon, CollectIcon } from "#web/components/blast-ui/Icons.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { compactBalance } from "#web/components/blast-ui/blocks/coin/holders-tape.ts";
import styles from "#web/components/blast-ui/blocks/coin/bonding-coin.module.css";

type Sale = Pick<SocialPresaleDetail["presale"], "symbol" | "sale_decimals" | "quote_symbol" | "quote_decimals">;
type Vault = Readonly<{ holders: bigint; creator: bigint; rewardsMeme: bigint; rewardsQuote: bigint; ownerMeme: bigint; ownerQuote: bigint }>;

function rewardRecipients(vault: Vault) {
  return {
    holders: vault.holders > 0 || vault.rewardsMeme > 0 || vault.rewardsQuote > 0,
    creator: vault.creator > 0 || vault.ownerMeme > 0 || vault.ownerQuote > 0,
  };
}

export function VaultRewards({ sale, vault, pending, retry }: Readonly<{ sale: Sale; vault?: Vault; pending?: boolean; retry?: () => void }>) {
  const { amountsHidden } = useShellPrefs();
  if (pending) return null;
  if (!vault) return <div className={styles.feeDelay} role="status">Pool rewards unavailable <KitButton variant="text"
    onClick={retry}>Retry</KitButton></div>;
  function token(atoms: bigint, decimals: number, symbol: string) {
    if (amountsHidden) return HIDDEN_AMOUNT;
    const amount = atomsGrouped(atoms, decimals);
    return <InspectValue label="Balance" value={amount + " " + symbol} copyValue={amount}>
      <span className={styles.feeToken}><strong>{compactBalance(amount)}</strong> <span>{symbol}</span></span>
    </InspectValue>;
  }
  function balance(label: string, meme: bigint, quote: bigint) {
    return <div><dt>{label}</dt><dd>
      {(quote > 0 || meme === BigInt(0)) && token(quote, sale.quote_decimals, sale.quote_symbol)}
      {meme > 0 && token(meme, sale.sale_decimals, sale.symbol)}
    </dd></div>;
  }
  const { holders, creator } = rewardRecipients(vault);
  if (!holders && !creator) return null;
  return <section className={styles.creatorFees} aria-label="Pool rewards">
    <div className={styles.creatorTitle}>
      <h2><span>{holders ? <CollectIcon /> : <CreatorIcon />}</span>{holders ? "Holder rewards" : "Creator"}</h2>
    </div>
    <dl className={styles.feeSummary}>
      {holders && balance("In the vault", vault.rewardsMeme, vault.rewardsQuote)}
      {holders && <div><dt>Holder share after Blast fees</dt><dd>{bpsPercent(vault.holders)}</dd></div>}
      {creator && balance(vault.creator ? "Creator available" : "Creator balance", vault.ownerMeme, vault.ownerQuote)}
    </dl>
  </section>;
}
