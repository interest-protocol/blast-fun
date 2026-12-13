"use client";

import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import Link from "next/link";

import { AvatarBall } from "../../../kit/AvatarBall.tsx";
import { Delta } from "../../../kit/Delta.tsx";
import type { RailCall, RailTalk } from "./post.ts";
import { PostArt } from "./PostArt.tsx";
import standout from "../Standout.module.css";

/** "1 post", "3 posts". */
export function postsWords(count: number): string {
  return `${count} ${count === 1 ? "post" : "posts"}`;
}

/**
 * The desktop Posts tab's right rail (`hp-rail`, hidden by kit.css under 960 px): "Talked about",
 * the coins several posts are about with their live figures, and "Calls", the calls that went
 * furthest (a press opens the post). A section with no rows is left out; with neither, the rail
 * keeps its track and stays quiet, so the feed beside it never re-measures.
 */
export function PostsRail({ talk, calls, onOpenCall }: Readonly<{
  talk: readonly RailTalk[];
  calls: readonly RailCall[];
  onOpenCall: (id: string) => void;
}>) {
  return (
    <aside aria-label="Post highlights" className="hp-rail">
      {talk.length ? (
        <section className="hp-rc">
          <h3 className="hp-rh">Talked about</h3>
          {talk.map((coin) => (
            <Link aria-label={coin.label} className="hp-rr" href={coin.href} key={coin.key}>
              <PostArt logo={coin.logo} small symbol={coin.symbol} />
              <span aria-hidden="true" className="hp-rn">
                <b>{`$${coin.symbol}`}</b>
                <small>{postsWords(coin.posts)}</small>
              </span>
              <span aria-hidden="true" className="hp-rv num">
                <span className={coin.marketCap && coin.standout?.marketCap ? standout.emphasis : undefined}>{coin.marketCap ?? ""}</span>
                {coin.change ? (
                  <Delta className={coin.standout?.change && coin.change.dir === "up" ? standout.emphasis : undefined} dir={coin.change.dir} text={coin.change.text} />
                ) : null}
              </span>
            </Link>
          ))}
        </section>
      ) : null}
      {calls.length ? (
        <section className="hp-rc">
          <h3 className="hp-rh">Calls</h3>
          {calls.map((call) => (
            <BoardAction surface="call" aria-label={call.label} key={call.id} onClick={() => onOpenCall(call.id)}>
              <AvatarBall decorative name={call.who} size="sm" src={call.avatar} tone={call.tone} toneKey={call.toneKey} />
              <span aria-hidden="true" className="hp-rn">
                <b>{call.who}</b>
                <small>{call.from ? `$${call.symbol} · from ${call.from}` : `$${call.symbol}`}</small>
              </span>
              <span aria-hidden="true" className="hp-mx num">{call.multiple}</span>
            </BoardAction>
          ))}
        </section>
      ) : null}
    </aside>
  );
}
