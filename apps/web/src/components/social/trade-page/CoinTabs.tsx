"use client";

import { useState, type ReactNode } from "react";

import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import type { LinkedUnits } from "#web/components/blast-ui/blocks/coin/linked-holders.ts";
import { LinksBody } from "#web/components/blast-ui/blocks/coin/LinkedWallets.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { sectionData } from "#web/components/launchpad/coin/coin-view.ts";

import { CoinHoldersTape } from "../bonding/CoinHoldersTape.tsx";
import { useCoinLinks } from "../bonding/coin-linked-holders.ts";
import { CurrentMap, useCountingHolders } from "../bonding/CurrentMap.tsx";
import type { WalletCoinView } from "../coins/coin-model.ts";
import styles from "./board.module.css";
import type { MarketView } from "./trade-market-view.ts";
import { WalletTrades } from "./TradeLists.tsx";

const TABS = ["chart", "holders", "map", "trades"] as const;
type Tab = (typeof TABS)[number];
const NAMES: Readonly<Record<Tab, string>> = { chart: "Chart", holders: "Holders", map: "Bubble map", trades: "Your trades" };
/** The same four in a phone's width. */
const SHORT: typeof NAMES = { ...NAMES, map: "Map", trades: "Trades" };

type TabsProps = Readonly<{
  coin: WalletCoinView; view: MarketView; expected: ExpectedDeployment | null;
  /** Coins in circulation, for the map's shares. */
  supply: LinkedUnits["circulating"];
  /** The wallet whose trades are "yours"; undefined signed out. */
  address: string | undefined;
  nowMs: number;
  children: ReactNode;
}>;

/** Which tabs this coin has: SUI and USDC have no holders or map here, and a guest has no trades. */
const tabsOf = (major: boolean, address: string | undefined) => TABS.filter((id) => (id !== "trades" || address) && (!major || id === "chart" || id === "trades"));

function Holders({ coin, view: { coinType, decimals, launch }, expected }: Pick<TabsProps, "coin" | "view" | "expected">) {
  const page = launch && sectionData(launch.coin);
  if (!launch || !page) return <CoinHoldersTape coinType={coinType} source={{ symbol: coin.symbol }} />;
  const { dev, launcher, supply } = page;
  return <CoinHoldersTape coinType={coinType} source={{
    launchId: launch.launchId, expected, symbol: coin.symbol, supply: supply?.toString() ?? null, decimals,
    dev: dev ? { address: dev, symbol: coin.symbol } : undefined,
    launcher: launcher && launcher !== dev ? { address: launcher, symbol: coin.symbol } : undefined,
  }} />;
}

function About({ tab, ...props }: Omit<TabsProps, "children"> & Readonly<{ tab: Exclude<Tab, "chart"> }>) {
  const { coin, view: { coinType, decimals, launch }, expected, supply, address, nowMs } = props;
  if (tab === "holders") return <Holders {...props} />;
  if (tab === "trades") return <WalletTrades address={address} coinType={coinType} key={address} nowMs={nowMs} symbol={coin.symbol} />;
  const dev = (launch && sectionData(launch.coin)?.dev) ?? null;
  return <BubbleMap coinType={coinType} dev={dev} expected={expected} units={{ symbol: coin.symbol, decimals, iconUrl: coin.iconUrl, circulating: supply }} />;
}

/**
 * The coin's chart, and what else there is to know about it in the same place. The chart keeps its room under the other
 * three, so the page below never moves, and it is where it was when the trader comes back to it.
 */
export function CoinTabs({ children, ...about }: TabsProps) {
  const [asked, setTab] = useState<Tab>("chart");
  const names = usePhoneLayout() ? SHORT : NAMES;
  const tabs = tabsOf(about.view.major, about.address);
  // A tab that went with the wallet or the coin gives the chart back.
  const tab = tabs.includes(asked) ? asked : "chart";
  return <div className={styles.tabbed} data-tab={tab}>
    <Seg aria-label="About this coin" className={styles.tabs} items={tabs.map((value) => ({ value, label: names[value] }))} onValueChange={setTab} tight value={tab} />
    <div className={styles.plot} inert={tab !== "chart"}>{children}</div>
    {tab === "chart" ? null : <section aria-label={NAMES[tab]} className={styles.about}><About {...about} tab={tab} /></section>}
  </div>;
}

function BubbleMap({ coinType, expected, dev, units }: Readonly<{ coinType: string; expected: ExpectedDeployment | null; dev: string | null; units: LinkedUnits }>) {
  const read = useCoinLinks(coinType, expected, true, dev, true);
  const counting = useCountingHolders(coinType, !read.links && (!read.pending || read.retrying === true));
  const { distributions: sample } = read;
  const missing = read.uncovered && !read.failed && !read.pending && sample && !sample.failed && !sample.pending && !sample.snapshot;
  return <div data-holders-map="">{counting || missing ? <CurrentMap coinType={coinType} units={units} /> : <LinksBody read={read} units={units} />}</div>;
}
