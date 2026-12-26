"use client";

import { IntentLink as Link } from "../../../NavigationLink.tsx";

import { Delta } from "../../../kit/Delta.tsx";
import { kitSlots } from "../../../kit/board-slots.ts";
import { tradesWords, type RailCoin } from "./post.ts";
import { PostArt } from "./PostArt.tsx";
import standout from "../Standout.module.css";

/**
 * The desktop Theses tab's right rail (`hp-rail`, hidden by kit.css under 960 px): "Most traded",
 * the coins on Launches with the most trades in the window, with their live figures. With none,
 * the rail keeps its track and stays quiet, so the feed beside it never re-measures.
 */
export function PostsRail({ traded }: Readonly<{ traded: readonly RailCoin[] }>) {
  return (
    <aside aria-label="Most traded coins" className="hp-rail">
      {traded.length ? (
        <section className="hp-rc">
          <h3 className="hp-rh">Most traded</h3>
          {traded.map((coin) => (
            <Link destinationCoin={{ ...coin, address: coin.toneKey }} aria-label={coin.label} className={kitSlots.railCoin} href={coin.href} key={coin.key}>
              <PostArt logo={coin.logo} small symbol={coin.symbol} toneKey={coin.toneKey} />
              <span aria-hidden="true" className="hp-rn">
                <b>{`$${coin.symbol}`}</b>
                <small>{tradesWords(coin.trades, coin.window)}</small>
              </span>
              <span aria-hidden="true" className="hp-rv num">
                <span className={coin.marketCap && coin.standout?.marketCap ? standout.emphasis : undefined}>{coin.marketCap ?? ""}</span>
                {coin.change ? (
                  <Delta className={coin.standout?.change && coin.change.dir === "up" ? standout.emphasis : undefined} dir={coin.change.dir} period={coin.change.period} text={coin.change.text} />
                ) : null}
              </span>
            </Link>
          ))}
        </section>
      ) : null}
    </aside>
  );
}
