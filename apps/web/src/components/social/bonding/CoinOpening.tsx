"use client";

import { useLayoutEffect, useRef } from "react";

import { coreCoin, countsHolders, indexedPoolCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { PRICE_DELAY_NOTICE } from "#web/components/launchpad/coin/price-delay.ts";
import { CoinIdentityMarks } from "#web/components/blast-ui/CoinIdentityMarks.tsx";
import { CoinLoading } from "#web/components/blast-ui/blocks/coin/CoinLoading.tsx";
import { HeaderFacts } from "#web/components/blast-ui/blocks/coin/HeaderFacts.tsx";
import { useServiceNotice } from "#web/components/blast-ui/service-notices.ts";
import type { OpeningCoin } from "#web/components/blast-ui/opening-coin.ts";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import type { OpeningPoolChart } from "#web/components/social/coins/OpeningPoolChart.tsx";
import { CoinIdentityHeader, CoinPriceFigure, MarketPriceRow, type PriceMoveLabel } from "./CoinHeaderParts.tsx";
import styles from "./CoinOpening.module.css";

/**
 * The coin page's frame, drawn the moment its row is pressed: the coin's own picture, name and figures from that row,
 * where the page will put them, and the page's placeholders for the rest. The page replaces it in one commit. It is a
 * picture of the page, so nothing in it can be pressed or read out; the route status says which coin is opening. Only
 * the picture is inert: an inert cover would let a second tap through to the Buy button of the row under it.
 */
export function CoinOpening({ coin, late = false, chart }: Readonly<{ coin: OpeningCoin; late?: boolean; chart?: OpeningChart }>) {
  const cover = useRef<HTMLDivElement>(null);
  // A phone turned to desktop width, or back, brings other lists under the frame.
  const phone = usePhoneLayout();
  useLayoutEffect(() => holdPage(cover.current?.parentElement), [phone]);
  return <div className={styles.cover} data-opening-coin="" ref={cover}>
    <div className={styles.column} inert><CoinPicture coin={coin} cover late={late} chart={chart} /></div>
  </div>;
}

/** Draws a listed coin's or a graduated sale's candles once its code is here. */
export type OpeningChart = typeof OpeningPoolChart;

/** The frame itself, with what the pressed row knew, and a pool coin's candles once the press's reads are here. */
export function CoinPicture({ coin, late, cover = false, chart: Chart }: Readonly<{ coin: OpeningCoin; late: boolean; cover?: boolean; chart?: OpeningChart }>) {
  const { address, presaleId } = coin;
  // Nobody counts the buys and sells of SUI or of a coin from a presale.
  const counted = !presaleId && !(address && indexedPoolCoin(address)?.major);
  return <CoinLoading cover={cover} flow={counted} identity={<Identity coin={coin} />} price={<Price coin={coin} late={late} />}
    chart={Chart && address ? (waiting) => <Chart coinType={address} presaleId={presaleId} waiting={waiting} /> : undefined} />;
}

/**
 * Takes the covered page, its side column and a phone's 24h strip out of the keyboard's reach, and gives them back when
 * the coin never opens, with the focus a keyboard press left on its row. Home's own header, tab bar and dock stay in
 * view, so only its lists are taken.
 */
function holdPage(column: HTMLElement | null | undefined) {
  const page = column?.querySelector<HTMLElement>("[data-home-lists]") ?? column?.querySelector<HTMLElement>("#view");
  const shell = column?.parentElement;
  // Home keeps the shell's waiting strip, hidden, beside its own.
  const strips = shell?.querySelectorAll<HTMLElement>("[data-shell-strip]") ?? [];
  const covered = [page, shell?.querySelector<HTMLElement>(":scope > aside"), ...strips].filter((part) => part != null);
  const focused = document.activeElement;
  for (const part of covered) part.inert = true;
  column?.setAttribute("data-covered", "");
  return () => {
    column?.removeAttribute("data-covered");
    for (const part of covered) part.inert = false;
    if (focused instanceof HTMLElement && covered.some((part) => part.contains(focused)) && document.activeElement === document.body) focused.focus({ preventScroll: true });
  };
}

function Identity({ coin }: Readonly<{ coin: OpeningCoin }>) {
  const { name, symbol, address, logo } = coin;
  return <CoinIdentityHeader compact metadataInChart status="" graduated={false} name={name || symbol} symbol={symbol}
    coin={{ key: address ?? symbol, coinType: address, iconUrl: logo, round: false }}
    mark={<CoinIdentityMarks coinName={name || symbol} verified={coin.verified} community={coin.verifiedCommunity} />} />;
}

/** The header's move is the day's: a row on another window, or a coin younger than a day, leaves it out. */
function dayMove({ activity, change }: OpeningCoin): PriceMoveLabel | null {
  if (!change || change.period || activity?.volume.window !== "24h") return null;
  return { value: <>{change.text} <span>24h</span></>, direction: change.dir === "flat" ? undefined : change.dir };
}

/** The coin's own day of trades: not another window's, nor what a trader's follows made of it. */
function dayVolumeText(activity: OpeningCoin["activity"]) {
  if (!activity || activity.volume.window !== "24h" || activity.volume.followed) return undefined;
  return activity.volume.text ?? undefined;
}

function Price({ coin, late }: Readonly<{ coin: OpeningCoin; late: boolean }>) {
  // The figures are the row's at the press, so late ones keep the status icon yellow: a late list's, or a row's that calls its own old.
  const delayed = late || Object.values(coin.stats ?? {}).some((stat) => stat?.old);
  useServiceNotice(delayed ? PRICE_DELAY_NOTICE : null);
  const { address, marketCap, priceUsd, holders, activity } = coin;
  const uncounted = coin.kind !== "graduated" && address !== undefined && coreCoin(address) !== undefined && !countsHolders(address);
  return <MarketPriceRow coinHeader delayed={delayed} showCurrency={false}
    price={priceUsd ? <CoinPriceFigure price={priceUsd} tradeId={null} /> : undefined}
    cap={{ figure: marketCap ?? undefined }} change={dayMove(coin)}
    facts={<HeaderFacts waiting facts={[
      { label: "24h volume", value: dayVolumeText(activity) },
      { label: "Liquidity", value: undefined },
      { label: "Holders", value: holders?.toLocaleString("en-US") ?? (uncounted ? null : undefined) },
      { label: "ATH", value: undefined },
      { label: "Supply", value: undefined },
    ]} />} />;
}
