"use client";

import { playCoinCue, type CoinCue } from "#web/components/blast-ui/coin-motion.ts";
import { tradeFeedback } from "#web/components/blast-ui/blocks/home/use-confirmed-buy.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { AnimationControl } from "#web/components/blast-ui/ThemeControl.tsx";
import { useLayoutEffect, useRef, useState } from "react";
import { KitDefs } from "#web/components/blast-ui/kit/icons-coin.tsx";
import { DesktopCoinRow } from "#web/components/blast-ui/blocks/home/desktop/DesktopCoinRow.tsx";
import { DesktopCoinCard } from "#web/components/blast-ui/blocks/home/desktop/DesktopCoinCard.tsx";
import { PhoneCoinRow } from "#web/components/blast-ui/blocks/home/phone/PhoneCoinRow.tsx";
import { PhoneCoinCard } from "#web/components/blast-ui/blocks/home/phone/PhoneCoinCard.tsx";
import { NEW_LANE, QUICK_BUY_2_SUI } from "#web/components/blast-ui/blocks/home/desktop/example-coins.ts";
import { RankMotion } from "#web/components/blast-ui/blocks/home/RankMotion.tsx";
import { useRankHold } from "#web/components/blast-ui/blocks/home/use-rank-hold.ts";
import { ThemeControl } from "#web/components/blast-ui/ThemeControl.tsx";
import styles from "./MotionLab.module.css";

function sample(id: number) {
  const coin = NEW_LANE[id % NEW_LANE.length]!;
  return { ...coin, key: String(id), age: id > 8 ? "1s" : coin.age, logo: "/dev/ui/frame/coin-art?asset=" + String(id % 5).repeat(64) + ".poster.webp" };
}

export function MotionLab() {
  const [grid, setGrid] = useState(false);
  const [phone, setPhone] = useState(false);
  const [count, setCount] = useState(8);
  const [progress, setProgress] = useState<number | null>(0);
  const [receipt, setReceipt] = useState("");
  const stage = useRef<HTMLElement>(null);
  const cue = useRef<CoinCue | null>(null);
  const playing = useRef<Animation | null>(null);
  const coins = Array.from({ length: 8 }, (_, i) => {
    const coin = sample(count - i);
    return i ? coin : { ...coin, progress, kind: progress === null ? "graduated" as const : "bonding" as const };
  });
  const spawn = (size = 1) => {
    cue.current = "spawn";
    setCount(n => n + size);
    setProgress(0);
    setReceipt("");
  };
  const advance = (value: number | null) => {
    cue.current = value === null ? "graduation" : value === 1 ? "activation" : "milestone";
    setProgress(value);
  };
  const stream = () => {
    let remaining = 20;
    playing.current?.cancel();
    const next = () => {
      if (!stage.current || remaining === 0 || document.hidden) return;
      remaining -= 1;
      spawn();
      playing.current = stage.current.animate([], 200);
      playing.current.onfinish = next;
    };
    next();
  };
  const settle = (confirmed: boolean) => {
    const bolt = stage.current?.querySelector<HTMLElement>(".k-qbuy, .lg-qb");
    if (bolt) tradeFeedback(bolt, confirmed);
    setReceipt(confirmed ? "Confirmed" : "Failed");
  };
  useLayoutEffect(() => () => playing.current?.cancel(), []);
  useLayoutEffect(() => {
    const row = stage.current?.querySelector<HTMLElement>('[data-stat="' + count + '"]');
    if (row && cue.current) playCoinCue(row, cue.current, (progress ?? 0) * 100);
    cue.current = null;
  }, [count, progress]);
  const group = String(grid) + String(phone);
  const held = useRankHold(coins, coin => coin.key, group);
  const Row = phone ? PhoneCoinRow : DesktopCoinRow;
  return <main className={styles.lab} data-kit="">
    <KitDefs />
    <div className={styles.tools}>
      <KitButton size="xs" onClick={() => spawn()}>Spawn</KitButton>
      <KitButton size="xs" onClick={() => spawn(5)}>Batch</KitButton>
      <KitButton size="xs" onClick={() => setGrid(!grid)}>{grid ? "List" : "Grid"}</KitButton>
      <KitButton size="xs" onClick={() => setPhone(!phone)}>{phone ? "Desktop" : "Phone"}</KitButton>
      <KitButton size="xs" onClick={stream}>Stream</KitButton>
      <KitButton size="xs" onClick={() => advance(1)}>First buy</KitButton>
      {[25, 50, 75, 90, 100].map(value => <KitButton size="xs" key={value} onClick={() => advance(value)}>{value}%</KitButton>)}
      <KitButton size="xs" onClick={() => advance(null)}>Graduate</KitButton>
      <KitButton size="xs" onClick={() => settle(true)}>Success</KitButton>
      <KitButton size="xs" onClick={() => settle(false)}>Failure</KitButton>
      <ThemeControl />
      <AnimationControl />
      <output>{receipt}</output>
    </div>
    <section ref={stage} className={styles.stage} data-grid={grid || undefined} data-preview="">
      <h2>{progress === null ? "Graduated" : progress ? "Bonding · " + progress + "%" : "New"}</h2>
      <RankMotion group={group} order={JSON.stringify(held.rows.map(c => c.key))} anchor={held.anchor} {...held.controls} className={grid ? styles.cards : styles.rows}>
        {held.rows.map(coin => {
          const props = { coin, quickBuy: { ...QUICK_BUY_2_SUI, amount: "2" }, onQuickBuy: () => setReceipt("Pending " + coin.symbol) };
          if (grid && !phone) return <DesktopCoinCard key={coin.key} {...props} inactive={held.inactive.has(coin.key)}
            watch={{ key: coin.key, lane: "new" }} />;
          return <div key={coin.key} data-list-row={coin.key} data-list-lane="new" data-stat={coin.key} inert={held.inactive.has(coin.key)}>
            {grid ? <PhoneCoinCard {...props} /> : <Row lane={coin.progress === null ? "graduated" : "new"} {...props} />}
          </div>;
        })}
      </RankMotion>
    </section>
  </main>;
}
