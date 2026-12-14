"use client";

import { Button } from "@base-ui/react/button";
import clsx from "clsx";

import { QuickBuy } from "../../../kit/QuickBuy.tsx";
import { CoinWell, Curve } from "./DesktopPost.tsx";
import { CoinLine } from "./PhonePost.tsx";
import { ShareIcon, SharedIcon } from "./post-icons.tsx";
import type { CurveSignal, PostHandlers } from "./post.ts";
import styles from "./PostsPanel.module.css";

export function CurveSignalCard({ signal, handlers, frame }: Readonly<{
  signal: CurveSignal;
  handlers: PostHandlers;
  frame: "desktop" | "phone";
}>) {
  const { coin, quickBuy, id, shared, volume, net, holders } = signal;
  const phone = frame === "phone";
  return (
    <article aria-label={`$${coin.symbol} bonding curve`} className={clsx("hp", styles.signal)} data-list-row={id}>
      <div className={styles.reason}>
        <div><strong>{signal.reason}</strong> <span>{signal.time}</span></div>
        <Button aria-label={shared ? "Link copied" : `Share $${coin.symbol}`} className={phone ? "hp-act" : "hp-n hp-rk hp-sh"} data-on={String(shared)} onClick={() => handlers.onShare(id)}>
          {shared ? <SharedIcon /> : <ShareIcon form={frame} />}
        </Button>
      </div>
      {phone ? (
        <>
          <div className={styles.phoneMarket}>
            <CoinLine coin={coin} />
            {quickBuy ? <QuickBuy {...quickBuy} form="phone-post" onClick={() => handlers.onBuy(id)} /> : null}
          </div>
          {coin.curve !== null ? <Curve percent={coin.curve} /> : null}
        </>
      ) : <CoinWell coin={coin} onBuy={(dialog) => handlers.onBuy(id, dialog)} post={signal} />}
      <dl aria-label="24 hour activity and current holders" className={styles.metrics}>
        {volume.text ? <div><dt>24h vol</dt><dd aria-label={volume.label}>{volume.text}</dd></div> : null}
        {net?.text ? <div><dt>24h net</dt><dd aria-label={net.say} data-tone={net.tone}>{net.text}</dd></div> : null}
        <div><dt>24h buyers</dt><dd data-tone="up">{signal.buyers}</dd></div>
        <div><dt>24h sellers</dt><dd data-tone="down">{signal.sellers}</dd></div>
        {holders !== null ? <div><dt>Holders</dt><dd>{holders}</dd></div> : null}
      </dl>
    </article>
  );
}
