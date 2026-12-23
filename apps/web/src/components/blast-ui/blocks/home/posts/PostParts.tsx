"use client";

import clsx from "clsx";
import type { ReactNode } from "react";

import { Delta, RollText } from "../../../kit/Delta.tsx";
import { Tile } from "../../../kit/Tile.tsx";
import { PositionWell } from "../../coin/PositionWell.tsx";
import standout from "../Standout.module.css";
import type { PostCoin } from "./post.ts";
import { curveColor, tileTint, wellWords } from "./post-parts.ts";
import { PostArt } from "./PostArt.tsx";
import styles from "./PostRow.module.css";

export type PostFrame = "desktop" | "phone";

/**
 * The coin well, one for every frame and every row: the coin on the left, its market cap (or
 * price) and the day's change in fixed columns on the right, so the figures of every row line up
 * even when one is missing; the curve under them while it fills. The whole well opens the coin.
 */
export function CoinWell({ coin, frame }: Readonly<{ coin: PostCoin; frame: PostFrame }>) {
  return (
    <PositionWell compact href={coin.href} label={wellWords(coin)}
        foot={coin.curve === null ? null : <Curve percent={coin.curve} />}
        position={{
          mark: <WellMark coin={coin} frame={frame} />,
          title: <span className={styles.ticker}>{`$${coin.symbol}`}</span>,
          // One name for the coin on a phone's row: its ticker. The link still says both.
          sub: frame === "phone" ? undefined : <span className={styles.name}>{coin.name}</span>,
          stats: [
            { label: coin.marketCap ? "MC" : "Price", value: coin.marketCap ?? coin.price ? <WellFigure coin={coin} /> : null },
            { label: "24h", value: coin.change ? <WellChange change={coin.change} coin={coin} /> : null },
          ],
        }} />
  );
}

/** Each frame's coin art: the desktop's rounded square, the phone's tile. */
function WellMark({ coin, frame }: Readonly<{ coin: PostCoin; frame: PostFrame }>) {
  return frame === "desktop"
    ? <PostArt logo={coin.logo} small symbol={coin.symbol} />
    : <Tile decorative size="sm" src={coin.logo} symbol={coin.symbol} tone={tileTint(coin.tone)} toneKey={coin.toneKey} />;
}

/** Market cap, or the price when the supply is unknown; its digits roll on a live update. */
function WellFigure({ coin }: Readonly<{ coin: PostCoin }>) {
  const cap = Boolean(coin.marketCap);
  return (
    <span className={cap && coin.standout?.marketCap ? standout.emphasis : undefined}>
      <RollText before={cap ? coin.before?.marketCap : undefined} text={coin.marketCap ?? coin.price ?? ""} tick={coin.tick} />
    </span>
  );
}

/** The day's change, bold when it stands out on the list. */
function WellChange({ coin, change }: Readonly<{ coin: PostCoin; change: NonNullable<PostCoin["change"]> }>) {
  return (
    <Delta before={coin.before?.change} className={coin.standout?.change && change.dir === "up" ? standout.emphasis : undefined}
      digits dir={change.dir} period={change.period} text={change.text} tick={coin.tick} />
  );
}

/** The curve bar under the well's figures; its width and colour are set on the element (no inline style attribute). */
export function Curve({ percent }: Readonly<{ percent: number }>) {
  const value = Math.max(0, Math.min(100, Math.floor(percent)));
  return (
    <span aria-hidden="true" className={styles.curve}>
      <span>Bonding curve</span>
      <span className={styles.bar}>
        <i className={styles.fill} ref={(node) => {
          node?.style.setProperty("--w", `${value}%`);
          node?.style.setProperty("--c", curveColor(value));
        }} />
      </span>
      <span className={clsx(styles.percent, "num")}>{`${value}%`}</span>
    </span>
  );
}

/** Buys against sells (or buyers against sellers), then the tap that shows more. */
export function Evidence({ up, down, children }: Readonly<{ up: ReactNode; down: ReactNode; children?: ReactNode }>) {
  return (
    <div className={styles.evidence}>
      <span className={styles.split}>
        <span data-tone="up">{up}</span>
        <span data-tone="down">{down}</span>
      </span>
      {children}
    </div>
  );
}

