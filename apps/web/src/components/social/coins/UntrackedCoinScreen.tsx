import { communityMarks, coreCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { CoinIdentityMarks } from "#web/components/blast-ui/CoinIdentityMarks.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { ChartLineIcon } from "#web/components/blast-ui/Icons.tsx";
import { CoinIdentityHeader } from "#web/components/social/bonding/CoinPageParts.tsx";
import { BuyKnownCoin } from "./BuyKnownCoin.tsx";

type UntrackedCoinScreenProps = Readonly<{ coinType: string; name: string; symbol: string; trading: boolean }>;

/** The page of a coin Blast has no market for: who it is, that nothing is charted yet, and Buy when the catalog has it. */
export function UntrackedCoinScreen({ coinType, name, symbol, trading }: UntrackedCoinScreenProps) {
  const known = coreCoin(coinType);
  const marks = communityMarks(coinType);
  const buyable = trading ? known : undefined;
  return (
    <div data-timed-page="coin" data-timing-state="settled">
      <CoinIdentityHeader coin={{ key: coinType, coinType, iconUrl: known?.logoUrl ?? null }} name={name} symbol={symbol} status="" graduated={false}
        mark={marks && <CoinIdentityMarks coinName={name} community={marks.verifiedCommunity} postQuantum={marks.postQuantum} />}
        actions={buyable && <BuyKnownCoin coinType={buyable.coinType} decimals={buyable.decimals} iconUrl={buyable.logoUrl} name={buyable.name} symbol={buyable.symbol} />} />
      <EmptyState framed icon={<ChartLineIcon />} title="No price or chart yet">
        {buyable ? `You can already buy $${buyable.symbol}.` : null}
      </EmptyState>
    </div>
  );
}
