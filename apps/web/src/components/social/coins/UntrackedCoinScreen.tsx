import { coinMarks, coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { CoinIdentityMarks } from "#web/components/blast-ui/CoinIdentityMarks.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { ChartLineIcon } from "#web/components/blast-ui/Icons.tsx";
import { PageBack } from "#web/components/blast-ui/PageBack.tsx";
import { CoinIdentityHeader } from "#web/components/social/bonding/CoinHeaderParts.tsx";
import { LiveCoinPromotions } from "#web/components/social/promotions/LiveCoinPromotions.tsx";
import { BuyKnownCoin } from "./BuyKnownCoin.tsx";
import styles from "./UntrackedCoinScreen.module.css";

type UntrackedCoinScreenProps = Readonly<{ coinType: string; name: string; symbol: string; iconUrl?: string | null; postQuantum?: string; verifiedTeam?: boolean; trading: boolean }>;

/** The page of a coin Blast has no market for: who it is, that nothing is charted yet, and Buy when the catalog has it. */
export function UntrackedCoinScreen({ coinType, name, symbol, iconUrl = null, postQuantum, verifiedTeam, trading }: UntrackedCoinScreenProps) {
  const known = coreCoin(coinType);
  const marks = { ...coinMarks(coinType, verifiedTeam), ...(postQuantum && { postQuantum }) };
  return (
    <div data-timed-page="coin" data-timing-state="settled">
      <PageBack header />
      <CoinIdentityHeader coin={{ key: coinType, coinType, iconUrl: known?.logoUrl ?? iconUrl }} name={name} symbol={symbol} status="" graduated={false}
        mark={<CoinIdentityMarks coinName={name} verified={marks.verified} community={marks.verifiedCommunity} postQuantum={marks.postQuantum} />} />
      <EmptyState framed icon={<ChartLineIcon />} title="No price or chart yet"
        action={trading && known && <BuyKnownCoin coinType={known.coinType} decimals={known.decimals} iconUrl={known.logoUrl} name={known.name} symbol={known.symbol} />} />
      {known && <div className={styles.promotions}>
        <LiveCoinPromotions coin={{ key: known.coinType, coinType: known.coinType, symbol: known.symbol, iconUrl: known.logoUrl, listed: true, offHome: true }} />
      </div>}
    </div>
  );
}
