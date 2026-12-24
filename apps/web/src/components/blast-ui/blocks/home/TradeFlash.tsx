import clsx from "clsx";
import { SellReturn } from "../../SellReturn.tsx";
import { popView, type TradePop } from "./desktop/coin.ts";
import styles from "./TradeFlash.module.css";

/** Replay the tint for each fill without remounting the link or trade controls. */
export function TradeFlash({ pop }: Readonly<{ pop?: TradePop | null }>) {
  return pop ? <span aria-hidden="true" className={styles.flash} data-home-trade-flash={pop.side} key={pop.id} /> : null;
}

/** A sell result can arrive while its bubble is on screen. Only a new fill replays the motion. */
export function TradeBubble({ pop, className }: Readonly<{ pop?: TradePop | null; className?: string }>) {
  if (!pop) return null;
  const { text, tier } = popView(pop);
  return (
    <span aria-hidden="true" className={clsx("hm-pop", className, pop.sellPosition && styles.curve)} data-side={pop.side} data-tier={tier} key={pop.id}>
      {pop.side === "sell" && pop.sellPosition && text !== "Sell" ? `Sold ${text}` : text}
      {pop.side === "sell" && <SellReturn value={pop.sellReturn} />}
    </span>
  );
}
