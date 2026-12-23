"use client";

import { useLayoutEffect, useRef, useState } from "react";

import { indexedPoolCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { HIDDEN_AMOUNT, NO_VALUE } from "@blast/core/web/format.ts";

import { CoinIdentityMarks } from "#web/components/blast-ui/CoinIdentityMarks.tsx";
import { CoinLoading } from "#web/components/blast-ui/blocks/coin/CoinLoading.tsx";
import { HeaderFacts } from "#web/components/blast-ui/blocks/coin/HeaderFacts.tsx";
import { useHeaderExtras } from "#web/components/blast-ui/header-extras.tsx";
import type { OpeningCoin } from "#web/components/blast-ui/opening-coin.ts";
import { priceWarning } from "#web/components/blast-ui/service-status.ts";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { CoinIdentityHeader, CoinPriceFigure, MarketPriceRow, type PriceMoveLabel } from "./CoinHeaderParts.tsx";
import styles from "./CoinOpening.module.css";

/**
 * The coin page's frame, drawn the moment its row is pressed: the coin's own picture, name and figures from that row,
 * where the page will put them, and the page's placeholders for the rest. The page replaces it in one commit. It is a
 * picture of the page, so nothing in it can be pressed or read out; the route status says which coin is opening. Only
 * the picture is inert: an inert cover would let a second tap through to the Buy button of the row under it.
 */
export function CoinOpening({ coin }: Readonly<{ coin: OpeningCoin }>) {
  const cover = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => holdPage(cover.current?.parentElement), []);
  return <div className={styles.cover} data-opening-coin="" ref={cover}>
    <div className={styles.column} inert>
      <CoinLoading identity={<Identity coin={coin} />} price={<Price coin={coin} />} />
    </div>
  </div>;
}

/**
 * Takes the covered page out of the keyboard's reach, and gives it back when the coin never opens, with the focus a
 * keyboard press left on its row. Home's own header, tab bar and dock stay in view, so only its lists are taken.
 */
function holdPage(column: HTMLElement | null | undefined) {
  const page = column?.querySelector<HTMLElement>("[data-home-lists]") ?? column?.querySelector<HTMLElement>("#view");
  if (!page) return undefined;
  const focused = document.activeElement;
  page.inert = true;
  return () => {
    page.inert = false;
    if (focused instanceof HTMLElement && page.contains(focused) && document.activeElement === document.body) focused.focus({ preventScroll: true });
  };
}

function Identity({ coin }: Readonly<{ coin: OpeningCoin }>) {
  const { name, symbol, address, logo } = coin;
  return <CoinIdentityHeader compact metadataInChart status="" graduated={false} name={name || symbol} symbol={symbol}
    coin={{ key: address ?? symbol, coinType: address, iconUrl: logo, round: false }}
    mark={<CoinIdentityMarks coinName={name || symbol} verified={coin.verified} community={coin.verifiedCommunity} />} />;
}

/** Only a pool coin's header carries the day's move, and only the day's: a row on another window leaves it out. */
function dayMove({ address, activity, change }: OpeningCoin): PriceMoveLabel | null {
  if (!change || change.period || activity?.volume.window !== "24h" || !address || !indexedPoolCoin(address)) return null;
  return { value: <>{change.text} <span>24h</span></>, direction: change.dir === "flat" ? undefined : change.dir };
}

/** The coin's own day of trades: not another window's, nor what a trader's follows made of it. */
function dayVolumeText(activity: OpeningCoin["activity"]) {
  if (!activity || activity.volume.window !== "24h" || activity.volume.followed) return undefined;
  return activity.volume.text ?? undefined;
}

function Price({ coin }: Readonly<{ coin: OpeningCoin }>) {
  const { amountsHidden } = useShellPrefs();
  // The figures are the row's at the press: late ones stay marked, whatever their list does meanwhile.
  const { prices } = useHeaderExtras();
  const [delayed] = useState(() => priceWarning(prices) !== null || Object.values(coin.stats ?? {}).some((stat) => stat?.old));
  const { marketCap, priceUsd, holders, activity } = coin;
  return <MarketPriceRow coinHeader delayed={delayed} showCurrency={false} priceLabel="Current pool price"
    price={priceUsd ? <CoinPriceFigure price={priceUsd} tradeId={null} /> : NO_VALUE}
    cap={{ figure: amountsHidden ? HIDDEN_AMOUNT : marketCap ?? NO_VALUE }} change={dayMove(coin)}
    facts={<HeaderFacts facts={[
      { label: "Liquidity", value: activity?.liquidity?.text },
      { label: "24h volume", value: dayVolumeText(activity) },
      { label: "Holders", value: holders?.toLocaleString("en-US") },
      { label: "USD high", value: undefined },
    ]} />} />;
}
