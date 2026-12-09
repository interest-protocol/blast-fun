"use client";

import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { useQuery } from "@tanstack/react-query";

import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { CoinIdentityMarks } from "#web/components/blast-ui/CoinIdentityMarks.tsx";
import { IntentLink } from "#web/components/blast-ui/NavigationLink.tsx";
import {
  compactQuoteAmount,
  quoteSymbol,
} from "#web/components/launchpad/discovery/discovery-model.ts";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { bpsPercent } from "@blast/core/lib/bps.ts";
import { timeLeft } from "@blast/core/lib/format.ts";
import type { LaunchPageDetails } from "@blast/core/modules/launchpad-coin/transfer.ts";
import type {
  DiscoveryMetrics,
  DiscoveryOpeningRound,
  DiscoveryRow,
} from "@blast/core/modules/launchpad-discovery/rows.ts";

import { shortCoinType } from "@blast/core/web/format.ts";
import { readBondingLaunchDetails } from "./bonding-client.ts";
import styles from "./bonding.module.css";

/** The featured carousel's bonding-curve slide, shared by the Bonding board and Home (kept apart so Home does not load the board). */
export function FeaturedCurve({
  row,
  featured,
  metrics,
  openingRound,
  nowMs,
  seed,
  className,
  timingAsOf,
  timingPending,
}: Readonly<{
  row: DiscoveryRow;
  featured: boolean;
  metrics?: DiscoveryMetrics;
  /** The response's `openingRounds` entry for this row; undefined from older servers. */
  openingRound?: DiscoveryOpeningRound;
  /** The page's clock, so the round's countdown first paints as the server did. */
  nowMs?: number;
  /** The server's read of this launch's details; undefined when it has none. */
  seed?: LaunchPageDetails | null;
  /** Home lays the slide on its carousel's surface. */
  className?: string;
  timingAsOf?: number;
  timingPending?: boolean;
}>) {
  const client = useAppQueryClient();
  const details = useQuery(
    {
      queryKey: queryKeys.bonding.launch(row.launchId),
      queryFn: ({ signal }) => readBondingLaunchDetails(row.launchId, signal),
      initialData: seed,
      staleTime: Infinity,
      retry: false,
    },
    client,
  );
  const title = row.name ?? row.symbol ?? shortCoinType(row.coinType);
  const cover = details.data?.cover;
  const postQuantum = row.postQuantum ?? details.data?.postQuantum;
  const href = coinPagePath(row.coinType);
  const featuredClass = className ? `${styles.featured} ${className}` : styles.featured;
  const attributes = {
    "data-list-row": `featured:${row.launchId}`,
    "data-has-cover": !!cover || undefined,
    "data-timing-state": timingPending ? "pending" : timingAsOf === undefined ? undefined : "settled",
    "data-timing-as-of": timingAsOf,
  };
  const content = <>
      {cover ? <span className={styles.cover}>
        {/* Published uploads are sanitized WebP files. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            alt=""
            height={cover.height}
            src={cover.url}
            width={cover.width}
          />
      </span> : null}
      <span className={styles.featuredBody}>
        <span className={styles.head}>
          <CoinMark
            coin={{
              key: row.coinType,
              coinType: row.coinType,
              iconUrl: row.iconUrl,
              round: false,
            }}
            size={55}
          />
          <span className={styles.featuredTitle}>
            <span>
              {kickerOf(row, featured)}
            </span>
            {/* The last word and the mark wrap as one box, so the mark never takes a line alone. */}
            <b>
              {(row.verifiedTeam || postQuantum) ? (
                <>
                  {title.trimEnd().slice(0, title.trimEnd().lastIndexOf(" ") + 1)}
                  <span className={styles.markTail}>
                    <span>{title.trimEnd().slice(title.trimEnd().lastIndexOf(" ") + 1)}</span>{" "}
                    <CoinIdentityMarks coinName={title} size="lg" verified={row.verifiedTeam} postQuantum={postQuantum} />
                  </span>
                </>
              ) : (
                title
              )}
            </b>
          </span>
        </span>
        {details.data?.tagline ? (
          <span className={styles.tagline}>{details.data.tagline}</span>
        ) : null}
        {row.lifecycle === "opening_round" ? (
          openingRound ? <RoundPot nowMs={nowMs} round={openingRound} row={row} /> : null
        ) : (
          <CurveProgress row={row} />
        )}
        <MarketMetrics lifecycle={row.lifecycle} metrics={metrics} />
      </span>
  </>;
  return postQuantum
    ? <div {...attributes} className={`${featuredClass} coinActionSurface`}>
        {content}
        <IntentLink aria-label={`Open ${title}`} className="coinPrimaryAction" href={href} />
      </div>
    : <IntentLink {...attributes} className={featuredClass} href={href}>{content}</IntentLink>;
}

/** The slide's small title. Bidders still filling an opening round's pot have no curve progress yet. */
function kickerOf(row: DiscoveryRow, featured: boolean): string {
  if (row.lifecycle === "opening_round") return "Opening round";
  const kicker = featured ? "Featured curve" : "Graduating";
  return row.progressBps === null ? kicker : `${kicker} · ${bpsPercent(row.progressBps)}${featured ? " to graduation" : ""}`;
}

function CurveProgress({ row }: Readonly<{ row: DiscoveryRow }>) {
  return (
    <>
      {row.quoteRemaining !== null ? (
        <span className={styles.featuredRaise}>
          {compactQuoteAmount(row.quoteRemaining, row.quoteDecimals, row.quoteType)}{" "}
          {quoteSymbol(row.quoteType)} <small>to graduate</small>
        </span>
      ) : null}
      {row.progressBps !== null ? (
        <progress
          aria-label="Progress to graduation"
          className={styles.bar}
          max={10_000}
          value={row.progressBps}
        />
      ) : null}
    </>
  );
}

/** "1,500 SUI in · Ends in 1h 3m": what bidders put in the pot so far. An empty pot shows only its countdown. */
function RoundPot({ row, round, nowMs }: Readonly<{ row: DiscoveryRow; round: DiscoveryOpeningRound; nowMs?: number }>) {
  const pot = round.potQuote !== "0";
  if (!pot && round.endsAtMs === null) return null;
  return (
    <span className={`${styles.featuredRaise} ${styles.roundPot}`}>
      {pot ? <>{compactQuoteAmount(round.potQuote, row.quoteDecimals, row.quoteType)} {quoteSymbol(row.quoteType)} <small>in</small></> : null}
      {round.endsAtMs !== null ? <RoundEnds endsAtMs={round.endsAtMs} lead={pot} nowMs={nowMs} /> : null}
    </span>
  );
}

/** "Ends in 1h 3m", ticking; nothing once the round has ended or before the clock is known. */
function RoundEnds({ endsAtMs, lead, nowMs }: Readonly<{ endsAtMs: number; lead: boolean; nowMs?: number }>) {
  const now = useNow(nowMs ?? 0);
  if (!now || endsAtMs <= now) return null;
  return <small>{lead ? " · " : ""}Ends in <span className="num">{timeLeft(endsAtMs - now)}</span></small>;
}

export function MarketMetrics({ metrics, lifecycle, className }: Readonly<{
  metrics?: DiscoveryMetrics;
  /** A curve in its opening round has not settled: it never shows an FDV. */
  lifecycle: DiscoveryRow["lifecycle"];
  className?: string;
}>) {
  const fdv = lifecycle === "opening_round" ? null : metrics?.market?.fdv_usd ?? null;
  if (!metrics || (metrics.holders === null && fdv === null)) {
    return null;
  }
  return (
    <span className={className ? `${styles.figures} ${className}` : styles.figures}>
      {fdv !== null ? (
        <span>
          FDV <b className="num">{readableUsd(fdv)}</b>
        </span>
      ) : null}
      {metrics.holders !== null ? (
        <span>
          Holders <b className="num">{metrics.holders.toLocaleString("en-US")}</b>
        </span>
      ) : null}
    </span>
  );
}
