import clsx from "clsx";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { CoinMark } from "../../CoinMark.tsx";
import { IntentLink } from "../../NavigationLink.tsx";
import { SkeletonBox, SkeletonRows, SkeletonText } from "../../Skeleton.tsx";
import { dollars, spanText } from "./people.ts";
import table from "./PeopleTable.module.css";
import styles from "./DevCoins.module.css";

/** One coin a dev made, and what they did with their own part of it. Whatever is not known is null. */
export type DevCoin = Readonly<{
  coinType: string; symbol: string; iconUrl: string | null;
  launchedMs: number | null; graduated: boolean;
  capUsd: string | null; highUsd: string | null;
  bag: "holds" | "sold_part" | "sold_all" | null;
  soldBps: number | null; lastSellMs: number | null;
}>;

const DAY = 86_400_000;

/** `Sold all, day 1`: a dev who left, and how soon. Selling a part says how much. */
export function bagText({ bag, soldBps, launchedMs, lastSellMs }: DevCoin): string | null {
  if (bag === null) return null;
  if (bag === "holds") return "Still holds";
  if (bag === "sold_part") return soldBps === null ? "Sold some" : soldBps < 100 ? "Sold under 1%" : `Sold ${Math.floor(soldBps / 100)}%`;
  return launchedMs === null || lastSellMs === null || lastSellMs < launchedMs ? "Sold all" : `Sold all, day ${(Math.floor((lastSellMs - launchedMs) / DAY) + 1).toLocaleString("en-US")}`;
}

const HEADS = [["who", "Coin"], ["age", "Age"], ["graduated", "Graduated"], ["value", "MC now"], ["high", "Highest MC"], ["bag", "Dev’s own bag"]] as const;
type Column = typeof HEADS[number][0];
const cell = (key: Column) => key === "who" ? table.who : clsx(key === "value" ? table.value : styles[key], table.end);

const none = <><span aria-hidden="true">—</span><span className="sr-only">Not known</span></>;

function Row({ coin, now }: Readonly<{ coin: DevCoin; now: number }>) {
  const age = coin.launchedMs !== null && now ? spanText(now - coin.launchedMs) : null;
  const bag = bagText(coin), high = dollars(coin.highUsd);
  const ticker = "$" + coin.symbol.replace(/^\$/, "");
  return <li className={clsx(table.row, styles.row)} data-stat={coin.coinType}>
    <span className={table.who}><CoinMark lazy size={28} coin={{ key: coin.coinType, coinType: coin.coinType, symbol: coin.symbol, iconUrl: coin.iconUrl }} /><b className={styles.ticker}>{ticker}</b></span>
    <span className={cell("age")}><span className="sr-only">Age </span>{coin.launchedMs === null ? none : <time dateTime={new Date(coin.launchedMs).toISOString()}>{age}</time>}</span>
    <span className={cell("graduated")} data-yes={coin.graduated || undefined}><span className="sr-only">Graduated </span>{coin.graduated ? "Yes" : "No"}</span>
    <span className={cell("value")}><span className="sr-only">Market cap now </span><b>{dollars(coin.capUsd) ?? none}</b></span>
    <span className={cell("high")}><span className="sr-only">Highest market cap </span>{high ?? none}</span>
    <span className={cell("bag")} data-left={coin.bag === "sold_all" || undefined}><span className="sr-only">Dev’s own bag </span>{bag ?? none}</span>
    <span className={clsx(table.line, styles.line)} aria-hidden="true">{[age, coin.graduated && "Graduated", high && `High ${high}`].filter(Boolean).join(" · ")}</span>
    <IntentLink className={styles.open} href={coinPagePath(coin.coinType)} aria-label={`Open ${ticker}`} />
  </li>;
}

const Head = () => <div className={clsx(table.head, styles.head, styles.row)} aria-hidden="true">{HEADS.map(([key, label]) => <span key={key} className={cell(key)}>{label}</span>)}</div>;

/** Every other coin a dev made: how far each got, and whether they stayed in it. Pressing a row opens that coin. */
export function DevCoins({ rows, now }: Readonly<{ rows: readonly DevCoin[]; /** The time the ages are told at; 0 while it is not known. */ now: number }>) {
  return <div className={clsx(table.people, styles.coins)}>
    <Head />
    <ol className={table.list} aria-label="Other coins by this dev">{rows.map(coin => <Row key={coin.coinType} coin={coin} now={now} />)}</ol>
  </div>;
}

/** The list on its way, with every figure in its final column. */
export function DevCoinsSkeleton({ count = 3 }: Readonly<{ count?: number }>) {
  return <div className={clsx(table.people, styles.coins)}>
    <Head />
    <SkeletonRows label="Loading the dev’s coins" count={count} className={clsx(table.list, table.loading)} rowClassName={clsx(table.row, styles.row)}>
      <span className={table.who}><SkeletonBox className={styles.mark} /><SkeletonText>$FROGE</SkeletonText></span>
      {HEADS.slice(1).map(([key]) => <span key={key} className={cell(key)}><SkeletonText>{key === "bag" ? "Still holds" : "$41.2K"}</SkeletonText></span>)}
      <span className={clsx(table.line, styles.line)}><SkeletonText>15d · High $41.2K</SkeletonText></span>
    </SkeletonRows>
  </div>;
}
