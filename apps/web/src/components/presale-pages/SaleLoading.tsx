"use client";

import { CoinLoading } from "#web/components/blast-ui/blocks/coin/CoinLoading.tsx";
import { useParams } from "next/navigation";
import { useState } from "react";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import type { SocialPresaleDetail } from "@blast/core/web/contracts/presales.ts";
import type { OpeningCoin } from "#web/components/blast-ui/opening-coin.ts";
import { useSaleCommit } from "#web/components/social/feed-ui/shell-bridge.tsx";
import { useOpenedCoin } from "#web/components/blast-ui/RouteFeedback.tsx";
import { OpenedCoinLoading } from "#web/components/social/bonding/coin-opening.tsx";
import { PageBack } from "#web/components/blast-ui/PageBack.tsx";
import { SkeletonText as Text } from "#web/components/blast-ui/Skeleton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import styles from "#web/components/blast-ui/RouteLoading.module.css";
import coinStyles from "#web/components/blast-ui/blocks/coin/bonding-coin.module.css";
import { cx } from "./cx";
import { SaleFirstScreenLoading } from "./SaleFirstScreen";
import { RaisingHead } from "./SaleHead";
import { SaleRowsLoading } from "./SaleRows";
import { SaleView } from "./SaleView";

export function SaleLoading({ presaleId: knownId }: Readonly<{ presaleId?: string }> = {}) {
  const params = useParams<{ presaleId: string }>();
  const presaleId = knownId ?? params?.presaleId;
  const client = useAppQueryClient();
  const [nowMs] = useState(() => Date.now());
  const pressed = useOpenedCoin() ?? undefined;
  const commit = useSaleCommit();
  const cached = presaleId ? client.getQueryData<SocialPresaleDetail>(queryKeys.presales.detail(presaleId)) : undefined;
  if (pressed?.kind === "graduated") return <OpenedCoinLoading coin={pressed} />;
  if (cached?.presale?.presale_id === presaleId && cached?.presale?.phase === "trading") return <SaleSkeleton listed />;
  if (cached && cached.presale?.presale_id === presaleId && cached.raise && cached.backers) {
    return (
      <div role="status" aria-label="Refreshing presale" aria-busy="true">
        <div inert><SaleView commit={commit} detail={cached} nowMs={nowMs} timingPending viewerEntry={null} /></div>
      </div>
    );
  }
  // A cold link may open either a sale or a traded coin. Wait for the phase before showing a body.
  const raising = pressed?.kind !== undefined || (cached?.presale?.presale_id === presaleId && cached?.presale?.phase !== undefined);
  return <><PageBack header /><SaleSkeleton coin={pressed} listed={raising ? false : undefined} /></>;
}

/**
 * The page's frame while the sale reads: the head, the first screen and the rows, each as tall as it will be.
 * `coin` is what the pressed row already showed of it; `note` says why it takes longer than a read.
 */
export function SaleSkeleton({ listed, coin, note }: Readonly<{ listed?: boolean; coin?: OpeningCoin; note?: string }>) {
  if (listed) return <CoinLoading />;
  return (
    <div
      aria-busy="true"
      role="status" aria-label={note ?? "Loading presale"}
      className={cx("sale-page")}
      data-route-loading="sale"
      data-sale-page=""
      data-shell-aside="wide"
    >
      <div className={cx("sale-top")} />
      <div className={cx("sale-main")}>
        {coin ? <RaisingHead byline={<Text>by the creator</Text>} coin={{ key: coin.address ?? coin.symbol, coinType: coin.address, iconUrl: coin.logo, round: false }}
          symbol={coin.symbol} verified={coin.verified === true} /> : <div aria-hidden="true" className={cx("sale-head")}><div className={coinStyles.presaleHead}><div className={coinStyles.identity}>
          <span className={coinStyles.heroMark}><span className={styles.shape} /></span>
          <div><h1><Text>$COIN</Text></h1><span className={coinStyles.byline}><Text>by the creator</Text></span></div>
        </div></div></div>}
        {note ? <p>{note}</p> : null}
        {listed === false ? <div className={cx("sale-body")} data-sale-content="">
          <SaleFirstScreenLoading />
          <SaleRowsLoading />
          <div className={cx("m-commitbar onSale")}>
            <KitButton aria-label="Loading presale action" block disabled size="xl"><Text>Buy COIN</Text></KitButton>
          </div>
        </div> : null}
      </div>
    </div>
  );
}
