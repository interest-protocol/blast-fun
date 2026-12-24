"use client";

import clsx from "clsx";

import { localDay, localSpan } from "@blast/core/web/format.ts";

import { DataList, DataRow, ListDay, RowTime } from "../../../DataList.tsx";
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

/** What a run came to: "Bought $170" in green, "Sold $84" in red. While the next page may still add to it, its figures wait in the room they take now. */
function RunTotals({ run }: Readonly<{ run: PostRun }>) {
  if (run.total === "waiting") {
    return <span className={styles.totals}>
      <span className="sr-only">Counting</span>
      {[run.bought, run.sold].map((figure) => figure ? <SkeletonText key={figure}>{figure}</SkeletonText> : null)}
    </span>;
  }
  return <span className={styles.totals}>
    {run.bought ? <span data-tone="up">{run.bought}</span> : null}
    {run.bought && run.sold ? <span className="sr-only">, </span> : null}
    {run.sold ? <span data-tone="down">{run.sold}</span> : null}
  </span>;
}

/** A run on its card: what it came to, then how many trades and whose, the sign that a press lists them. */
export function RunDeed({ run, symbol }: Readonly<{ run: PostRun; symbol: string }>) {
  return <span className={styles.deed}>
    <span className="sr-only">{`$${symbol} trades: `}</span>
    <RunTotals run={run} />
    <span className={clsx(thesis.badge, styles.count)}>
      {run.people.length > 1 ? <span className={styles.faces}><AvatarStack people={run.people.map(({ name, avatar, toneKey }) => ({ name, src: avatar, toneKey }))} /></span> : null}
      {run.total === "waiting" ? <SkeletonText>{runWords(run)}</SkeletonText> : runWords(run)}
      <ChevronIcon className={styles.go} />
    </span>
  </span>;
}

/** Under the window's title: how many trades and whose, then the first and the last of them. */
function RunSpan({ run }: Readonly<{ run: PostRun }>) {
  const [who, another] = run.people;
  const count = who && !another ? `${runWords(run)} by ${who.name}` : runWords(run);
  const span = localSpan(run.trades.at(-1)!.at, run.trades[0]!.at);
  if (run.total === "waiting") return <><SkeletonText>{count}</SkeletonText><br /><SkeletonText>{span}</SkeletonText></>;
  return <>{count}<br />{span}</>;
}

/** The first trade of each day, by its id, with the day's name. A run within one day names none: the window's head has it. */
function firstOfDays(trades: readonly PostTrade[], now: number): ReadonlyMap<string, string> {
  const days = new Map<string, PostTrade>();
  for (const trade of trades) {
    const day = new Date(trade.at).toDateString();
    if (!days.has(day)) days.set(day, trade);
  }
  if (days.size < 2) return new Map();
  const today = new Date(now).toDateString();
  return new Map([...days].map(([day, { id, at }]) => [id, day === today ? "Today" : localDay(at)]));
}

function TradeRow({ trade }: Readonly<{ trade: PostTrade }>) {
  const { who, side } = trade;
  const url = useExplorerUrl("tx", trade.digest);
  return <DataRow
    action={url ? <span className={styles.link}><TransactionLink href={url} /></span> : null}
    href={trade.href}
    mark={<AvatarBall decorative name={who.name} src={who.avatar} tone={who.tone} toneKey={who.toneKey} />}
    name={who.name}
    sub={<RowTime at={trade.at} />}
    tag={side === "buy" ? { text: "Bought", tone: "up" } : { text: "Sold", tone: "down" }}
    value={trade.amount ?? undefined}
    verified={who.verified ? "account" : false}
  />;
}

/** A run's trades by day, newest first, in a window of their own: the feed under it stays as it is. The coin's Sell and Buy stand over them. */
export function TradesWindow({ post, open, onClose, handlers, frame, now }: Readonly<{
  post: PostView | undefined; open: boolean; onClose: () => void; handlers: PostHandlers; frame: PostFrame; now: number;
}>) {
  const { run, coin } = post ?? {};
  const days = firstOfDays(run?.trades ?? [], now);
  return <KitWindow open={open && Boolean(run && coin)} onOpenChange={next => { if (!next) onClose(); }}>
    {post && run && coin ? <KitWindowPopup sub={<RunSpan run={run} />} title={`$${coin.symbol} trades`}>
      <div className={styles.head}>
        <RunTotals run={run} />
        <span className={styles.buy}><PostBuy frame={frame} handlers={handlers} post={post} /></span>
      </div>
      <DataList action inset items={run.trades} itemKey={trade => trade.id} label={`$${coin.symbol} trades`}
        row={trade => <>{days.has(trade.id) ? <ListDay>{days.get(trade.id)}</ListDay> : null}<TradeRow trade={trade} /></>} />
    </KitWindowPopup> : null}
  </KitWindow>;
}
