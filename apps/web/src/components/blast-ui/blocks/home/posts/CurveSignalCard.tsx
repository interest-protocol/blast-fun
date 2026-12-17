"use client";

import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import clsx from "clsx";
import { useId, useState } from "react";

import { DisclosureButton } from "../../../kit/DisclosureButton.tsx";
import { QuickBuy } from "../../../kit/QuickBuy.tsx";
import { StatIcon } from "../StatIcon.tsx";
import { ShareIcon, SharedIcon } from "./post-icons.tsx";
import type { CurveSignal, PostHandlers } from "./post.ts";
import { CoinWell, Evidence, PostFooter } from "./PostParts.tsx";
import styles from "./PostRow.module.css";

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * A market signal between the posts, in a post's shape so every row reads the same way: why it is
 * here and when, the coin well, buyers against sellers (the day's volume, net and holders on a tap),
 * then share beside the one-tap buy.
 */
export function CurveSignalCard({ signal, handlers, frame, detailsOpen = false }: Readonly<{
  signal: CurveSignal;
  handlers: PostHandlers;
  frame: "desktop" | "phone";
  /** Starts with the day's figures shown. */
  detailsOpen?: boolean;
}>) {
  const { coin, quickBuy, id, volume, net, holders } = signal;
  const [open, setOpen] = useState(detailsOpen);
  const details = useId();
  const desktop = frame === "desktop";
  const more = Boolean(volume.text || net?.text || holders !== null);
  return (
    <article aria-label={`$${coin.symbol} bonding curve`} className="hp" data-list-row={id}>
      <div className="hp-av">
        <span className={styles.mark}><StatIcon kind="tx" /></span>
      </div>
      <div className={clsx("hp-main", styles.main)}>
        <div className={styles.signalHead}>
          <span className={styles.reason}>{signal.reason}</span>
          <span className={styles.when}>{signal.time}</span>
        </div>
        <CoinWell coin={coin} frame={frame} />
        <PostFooter
          lead={(
            <Evidence down={count(signal.sellers, "seller", "sellers")} up={count(signal.buyers, "buyer", "buyers")}>
              {more ? (
                <DisclosureButton aria-controls={details} aria-expanded={open} aria-label={`Details for $${coin.symbol}`} onClick={() => setOpen(!open)} size="chip" variant="ghost">
                  Details
                </DisclosureButton>
              ) : null}
            </Evidence>
          )}
          actions={<SignalShare frame={frame} handlers={handlers} signal={signal} />}
          buy={quickBuy ? <QuickBuy {...quickBuy} form={desktop ? "desktop" : "phone-post"} onClick={(event) => handlers.onBuy(id, desktop ? event.shiftKey : undefined)} /> : null} />
        {more ? <SignalDetails hidden={!open} id={details} signal={signal} /> : null}
      </div>
    </article>
  );
}

/** The day's volume and net, and the holders now, behind the signal's Details tap. */
function SignalDetails({ signal: { volume, net, holders }, hidden, id }: Readonly<{ signal: CurveSignal; hidden: boolean; id: string }>) {
  return (
    <dl aria-label="24 hour activity and current holders" className={styles.details} hidden={hidden} id={id}>
      {volume.text ? <div><dt>24h vol</dt><dd aria-label={volume.label}>{volume.text}</dd></div> : null}
      {net?.text ? <div><dt>24h net</dt><dd aria-label={net.say} data-tone={net.tone}>{net.text}</dd></div> : null}
      {holders !== null ? <div><dt>Holders</dt><dd>{holders}</dd></div> : null}
    </dl>
  );
}

function SignalShare({ signal: { id, coin, shared }, handlers, frame }: Readonly<{ signal: CurveSignal; handlers: PostHandlers; frame: "desktop" | "phone" }>) {
  const desktop = frame === "desktop";
  return (
    <BoardAction surface={desktop ? "postShare" : "phonePostAction"} aria-label={shared ? "Link copied" : `Share $${coin.symbol}`} data-on={String(shared)}
      onClick={() => handlers.onShare(id)}>
      {shared ? <SharedIcon className={desktop ? "i ok-in" : undefined} /> : <ShareIcon className={desktop ? "i" : undefined} form={frame} />}
    </BoardAction>
  );
}
