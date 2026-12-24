"use client";

import clsx from "clsx";

import { DataList, DataRow, RowTime } from "../../../DataList.tsx";
import { ChevronIcon } from "../../../Icons.tsx";
import { AvatarBall, AvatarStack } from "../../../kit/AvatarBall.tsx";
import { KitWindow, KitWindowPopup } from "../../../kit/KitWindow.tsx";
import { SkeletonText } from "../../../Skeleton.tsx";
import { TransactionLink } from "../../../TransactionLink.tsx";
import { useExplorerUrl } from "../../../use-wallet-explorer.ts";
import { PostBuy } from "./PostBuy.tsx";
import { runWords, type PostHandlers, type PostRun, type PostTrade, type PostView } from "./post.ts";
import type { PostFrame } from "./PostParts.tsx";
import thesis from "../../coin/ThesisPost.module.css";
import styles from "./TradeRun.module.css";

/** What a run came to: "Bought $170" in green, "Sold $84" in red. While the next page may still add to it, its figures wait in place. */
function RunTotals({ run, symbol }: Readonly<{ run: PostRun; symbol: string }>) {
  if (run.total === "waiting") {
    return <span className={styles.totals}>
      <span className="sr-only">{`Counting $${symbol} trades`}</span>
      <SkeletonText>Bought $000 Sold $000</SkeletonText>
    </span>;
  }
  return <span className={styles.totals}>
    {run.bought ? <span data-tone="up">{run.bought}</span> : null}
    {run.bought && run.sold ? <span className="sr-only">, </span> : null}
    {run.sold ? <span data-tone="down">{run.sold}</span> : null}
  </span>;
}

/** A run on its card: what it came to, then who else is in it and how many trades, the sign that a press lists them. */
export function RunDeed({ run, symbol }: Readonly<{ run: PostRun; symbol: string }>) {
  return <span className={styles.deed}>
    <RunTotals run={run} symbol={symbol} />
    <span className={clsx(thesis.badge, styles.count)}>
      <AvatarStack people={run.people.slice(1).map(({ name, avatar, toneKey }) => ({ name, src: avatar, toneKey }))} />
      {run.total === "waiting" ? <SkeletonText>00 trades</SkeletonText> : runWords(run)}
      <ChevronIcon className={styles.go} />
    </span>
  </span>;
}

function TradeRow({ trade, now }: Readonly<{ trade: PostTrade; now: number }>) {
  const { who, side } = trade;
  const url = useExplorerUrl("tx", trade.digest);
  return <DataRow
    action={url ? <span className={styles.link}><TransactionLink href={url} /></span> : null}
    href={trade.href}
    mark={<AvatarBall decorative name={who.name} src={who.avatar} tone={who.tone} toneKey={who.toneKey} />}
    name={who.name}
    sub={<RowTime at={trade.at} now={now} />}
    tag={side === "buy" ? { text: "Bought", tone: "up" } : { text: "Sold", tone: "down" }}
    value={trade.amount ?? undefined}
    verified={who.verified ? "account" : false}
  />;
}

/** A run's trades, newest first, in a window of their own: the feed under it stays as it is. The coin's Sell and Buy stand over them. */
export function TradesWindow({ post, open, onClose, handlers, frame, now }: Readonly<{
  post: PostView | undefined; open: boolean; onClose: () => void; handlers: PostHandlers; frame: PostFrame; now: number;
}>) {
  const { run, coin } = post ?? {};
  return <KitWindow open={open && Boolean(run && coin)} onOpenChange={next => { if (!next) onClose(); }}>
    {post && run && coin ? <KitWindowPopup title={`$${coin.symbol} trades`}>
      <div className={styles.head}>
        <RunTotals run={run} symbol={coin.symbol} />
        <span className={styles.buy}><PostBuy frame={frame} handlers={handlers} post={post} /></span>
      </div>
      <DataList action inset items={run.trades} itemKey={trade => trade.id} label={`$${coin.symbol} trades`}
        row={trade => <TradeRow now={now} trade={trade} />} />
    </KitWindowPopup> : null}
  </KitWindow>;
}
