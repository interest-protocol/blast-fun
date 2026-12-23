"use client";

import clsx from "clsx";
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
import { SkeletonText as Text } from "#web/components/blast-ui/Skeleton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import styles from "#web/components/blast-ui/RouteLoading.module.css";
import coinStyles from "#web/components/blast-ui/blocks/coin/bonding-coin.module.css";
import fade from "#web/components/blast-ui/FadeCard.module.css";
import { cx } from "./cx";
import { SaleBackBar, SaleIdentity, SaleView } from "./SaleView";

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
  return <SaleSkeleton coin={pressed} listed={raising ? false : undefined} />;
}

/** The terms cards with their usual row counts; phones fold the allocations below the rules. */
const SKELETON_CARDS = [
  { title: "Tokenomics", rows: 5, folded: true },
  { title: "Where the money goes", rows: 5, folded: true },
  { title: "Rules", rows: 5, folded: false },
  { title: "Terms", rows: 3, folded: false },
];

/**
 * The Sale board's frame while the sale reads: the head (mark, name, pills, metadata), the main card and the terms.
 * `coin` is what the pressed row already showed of it.
 */
export function SaleSkeleton({ listed, coin }: Readonly<{ listed?: boolean; coin?: OpeningCoin }>) {
  if (listed) return <CoinLoading />;
  return (
    <div
      aria-busy="true"
      role="status" aria-label="Loading presale"
      className={cx("sale-page")}
      data-route-loading="sale"
      data-sale-page=""
      data-shell-aside="wide"
    >
      <div className={cx("sale-top")}>
        {listed === undefined ? <div aria-hidden="true" className={cx("backbar")} data-page-head=""><Text>Back</Text></div> : <SaleBackBar listed={listed} />}
      </div>
      <div className={cx("sale-main")}>
        <div className={clsx(coinStyles.presaleHead, cx("sale-head"))}>
          <div className={coinStyles.presaleTitle}>
            {coin ? <SaleIdentity coin={{ key: coin.address ?? coin.symbol, coinType: coin.address, iconUrl: coin.logo, round: false }}
              name={coin.name} symbol={coin.symbol} verified={coin.verified === true} /> : <div aria-hidden="true" className={coinStyles.identity} data-compact="">
              <span className={coinStyles.heroMark}><span className={styles.shape} /></span>
              <h1><Text>Presale name</Text></h1>
            </div>}
            <span aria-hidden="true" className={cx("sale-pills")}>{["Live", coin?.verified ? "Audited" : "Project team status"].map((pill) => <span className={cx("sale-pill")} key={pill}><Text>{pill}</Text></span>)}</span>
          </div>
          <div aria-hidden="true" className={coinStyles.headerMetadata}><Text>Coin Promote Dev account</Text></div>
        </div>
        {listed === false ? <div className={cx("sale-body")} data-sale-content="">
          <section aria-hidden="true" className={clsx(cx("card sale-raise"), fade.surface)}>
            <div className={cx("sale-raise-head")}>
              <span className={cx("sale-raised")}><b><Text>00,000 SUI</Text></b><span><Text>of 000K SUI</Text></span></span>
              <span className={cx("sale-raise-time")} data-raise-fact="Closes"><span><Text>Closes 00 Mon ’00</Text></span><b><Text>0d 0h left</Text></b></span>
            </div>
            <div className={cx("sale-raise-progress")}>
              <div className={cx("sale-raise-bar")} data-progress-bar="" />
              <span className={cx("sale-raise-percent")}><Text>00% funded</Text></span>
            </div>
            <div className={cx("sale-raise-foot")}>
              <span className={cx("sale-facts")}>
                {["Backers", "Launches on", "Total supply"].map((label) => <span data-raise-fact={label} key={label}><span>{label}</span><b><Text>Figure</Text></b></span>)}
              </span>
            </div>
          </section>
          <div aria-hidden="true" className={cx("sale-grid")}>
            {SKELETON_CARDS.map(({ title, rows, folded }) => (
              <section className={clsx(cx("card sale-card", folded && "skeleton-folded"), fade.surface)} key={title}>
                <div className={cx("sec-title")}><h2>{title}</h2></div>
                <dl className={cx("kv")}>
                  {Array.from({ length: rows }, (_, key) => <div key={key}><dt><Text>Details</Text></dt><dd><Text>Details</Text></dd></div>)}
                </dl>
              </section>
            ))}
          </div>
          <div className={cx("m-commitbar onSale")}>
            <span className={cx("t")}><b><Text>Presale action</Text></b><span><Text>Presale status</Text></span></span>
            <KitButton aria-label="Loading presale action" disabled size="xl"><Text>Commit USDC</Text></KitButton>
          </div>
        </div> : null}
      </div>
    </div>
  );
}
