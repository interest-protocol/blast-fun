"use client";

import clsx from "clsx";
import { CoinLoading } from "#web/components/blast-ui/blocks/coin/CoinLoading.tsx";
import { useParams } from "next/navigation";
import { useState } from "react";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import type { SocialPresaleDetail } from "@blast/core/web/contracts/presales.ts";
import { ArtworkMark } from "#web/components/blast-ui/ArtworkMark.tsx";
import type { OpeningCoin } from "#web/components/blast-ui/opening-coin.ts";
import { useOpenedCoin } from "#web/components/blast-ui/RouteFeedback.tsx";
import { OpenedCoinLoading } from "#web/components/social/bonding/coin-opening.tsx";
import { SkeletonText as Text } from "#web/components/blast-ui/Skeleton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import styles from "#web/components/blast-ui/RouteLoading.module.css";
import fade from "#web/components/blast-ui/FadeCard.module.css";
import { cx } from "./cx";
import { SaleBackBar, SaleName, SaleView } from "./SaleView";

export function SaleLoading({ presaleId: knownId }: Readonly<{ presaleId?: string }> = {}) {
  const params = useParams<{ presaleId: string }>();
  const presaleId = knownId ?? params?.presaleId;
  const client = useAppQueryClient();
  const [nowMs] = useState(() => Date.now());
  const pressed = useOpenedCoin() ?? undefined;
  const cached = presaleId ? client.getQueryData<SocialPresaleDetail>(queryKeys.presales.detail(presaleId)) : undefined;
  if (pressed?.kind === "graduated") return <OpenedCoinLoading coin={pressed} />;
  if (cached?.presale?.presale_id === presaleId && cached?.presale?.phase === "trading") return <SaleSkeleton listed />;
  if (cached && cached.presale?.presale_id === presaleId && cached.raise && cached.backers) {
    return (
      <div role="status" aria-label="Refreshing presale" aria-busy="true">
        <div inert><SaleView detail={cached} nowMs={nowMs} timingPending viewerEntry={null} /></div>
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
 * The Sale board's frame while the sale reads: the head (cover, name, pills, meta, actions), the main card and the terms.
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
        <div className={cx("sale-head")}>
          <div aria-hidden="true" className={cx("sale-cover")}>
            <span className={clsx(cx("sale-cover-art"), styles.shape)} />
            {coin ? <ArtworkMark coinType={coin.address} src={coin.logo} fallbackId={coin.address ?? coin.symbol} size={84} />
              : <span className={cx("skeleton-mark")} data-artwork-size={84} />}
          </div>
          <div aria-hidden="true" className={cx("sale-id")}>
            <div className={cx("sale-id-text")}>
              <div className={cx("sale-name-row")}>
                {coin ? <SaleName sale={{ name: coin.name, symbol: coin.symbol, verified_team: coin.verified === true }} />
                  : <h1 className={cx("sale-name")}><Text>Presale name</Text> <span className={cx("sale-ticker")}><Text>$Symbol</Text></span></h1>}
                <span className={cx("sale-pills")}>{["Live", "Project team status"].map((pill) => <span className={cx("sale-pill")} key={pill}><Text>{pill}</Text></span>)}</span>
              </div>
              <span className={cx("sale-meta skeleton-meta")}>{["Created by 0x0000…0000", "Address 0x0000…0000"].map((byline) => <span key={byline}><Text>{byline}</Text></span>)}</span>
            </div>
            <span className={cx("sale-actions")}><span className={clsx(cx("skeleton-actions"), styles.shape)} /></span>
          </div>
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
                  {Array.from({ length: rows }, (_, key) => <div key={key}><dt><Text>Details</Text></dt><dd><Text>Reading</Text></dd></div>)}
                </dl>
              </section>
            ))}
          </div>
          <div className={cx("m-commitbar onSale")}>
            <span className={cx("t")}><b><Text>Presale action</Text></b><span><Text>Presale status</Text></span></span>
            <KitButton aria-label="Loading presale action" disabled><Text>Buy allocation</Text></KitButton>
          </div>
        </div> : null}
      </div>
    </div>
  );
}
