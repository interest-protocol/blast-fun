"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";

import { HOME_DEFAULT_WINDOW } from "@blast/core/modules/social/contracts/home.ts";
import type { PortfolioCoin } from "@blast/core/modules/social/contracts/portfolio.ts";
import { HeldCoinList } from "#web/components/blast-ui/blocks/home/wallet/HeldCoinList.tsx";
import { PencilIcon } from "#web/components/blast-ui/Icons.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import controls from "#web/components/blast-ui/kit/Toolbar.module.css";
import type { ToastCoin } from "#web/components/blast-ui/Toasts.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { atomsNumber, liveCoin } from "../app-home/portfolio/portfolio-model.ts";
import { priceOf, usePortfolioPrices } from "../app-home/portfolio/use-portfolio.tsx";
import { useCoinReads } from "../app-home/use-following-rows.ts";
import { useHomeWalletIdentity } from "../app-home/use-trading-portfolio.ts";
import { heldCoinNote, heldCoinRow, heldCoins, type HeldCoin } from "../app-home/wallet/wallet-model.ts";
import { homeCoinKey } from "../coin-home/home-model.ts";
import { portfolioQuery } from "../queries.ts";
import { useSocialViewer } from "../SignInGate.tsx";
import styles from "./AddThesis.module.css";
import { openThesisPicker } from "./thesis-window.ts";
import { useThesisTurn, useViewerScope } from "./use-theses.ts";

const signedOut = async () => null;

/** What the wallet in use holds, as Home's own read of it stands: asking here costs no request. */
function useHoldings() {
  const { getAccessToken = signedOut } = useSocialViewer();
  const { address } = useHomeWalletIdentity();
  return useQuery({ ...portfolioQuery(getAccessToken, undefined, false, address), enabled: false }, useAppQueryClient()).data ?? null;
}

/**
 * "Add thesis" on Home's Theses tab: the window a buy opens, starting with the coins the viewer holds. It shows while
 * they may post and hold a coin with a price. Whether Blast lists that coin is only asked on the press, so who holds
 * nothing but unlisted coins can meet the empty list. Its room in the row is always kept: what they hold is known after
 * the page is, and nothing may move then.
 */
export function AddThesis() {
  const viewer = useViewerScope();
  const holds = useHoldings()?.coins?.some((coin) => coin.value_usd !== null) ?? false;
  const mayPost = useThesisTurn(holds)?.open === true;
  return (
    <KitButton className={clsx(controls.action, styles.add)} disabled={!holds || !mayPost} icon={<PencilIcon />} onClick={() => openThesisPicker(viewer, ThesisCoins)}>
      <span className={styles.words}>Add thesis</span>
    </KitButton>
  );
}

const marketKey = (coin: PortfolioCoin) => homeCoinKey({ coin_type: coin.coin_type, presale_id: coin.presale_id ?? null });

function heldCoin(coin: PortfolioCoin): HeldCoin | null {
  if (coin.decimals == null) return null;
  return {
    key: coin.coin_type, coinType: coin.coin_type, symbol: coin.symbol, name: coin.name ?? coin.symbol, iconUrl: coin.icon_url ?? null,
    atoms: BigInt(coin.balance), amount: atomsNumber(coin.balance, coin.decimals), value: coin.value_usd === null ? null : Number(coin.value_usd),
    ...(coin.verified_team && { verifiedTeam: true as const }),
  };
}

/**
 * The coins the viewer holds that take a thesis: the server refuses one Blast does not list, or whose market is not open
 * yet. Only the market's answer says so, and a coin it did not answer for is not listed.
 */
function ThesisCoins({ onPick }: Readonly<{ onPick: (coin: ToastCoin) => void }>) {
  const { amountsHidden } = useShellPrefs();
  const [query, setQuery] = useState("");
  const holdings = useHoldings();
  const prices = usePortfolioPrices(holdings);
  const all = holdings?.coins;
  const market = useCoinReads(useMemo(() => new Set(all?.map(marketKey)), [all]), HOME_DEFAULT_WINDOW, true);
  const open = new Set(market.coins.filter((coin) => coin.lifecycle === "migrated").map(homeCoinKey));
  const coins = (all ?? []).filter((coin) => open.has(marketKey(coin))).flatMap((coin) => heldCoin(liveCoin(coin, priceOf(prices, coin))) ?? []);
  const rows = market.loading ? null : heldCoins(coins, query);
  const failed = coins.length === 0 && market.retries.length > 0;

  function pick(key: string) {
    const coin = coins.find((held) => held.key === key);
    if (coin) onPick(coin);
  }
  function readAgain() {
    for (const retry of market.retries) void retry();
  }

  return <HeldCoinList query={query} onQuery={setQuery} onPick={pick}
    rows={rows?.map((coin) => heldCoinRow(coin, amountsHidden, "Write a thesis")) ?? null}
    note={heldCoinNote(rows, coins.length > 0, failed ? "Your coins couldn’t load" : "None of your coins can have a thesis yet")}
    emptyAction={failed && <KitButton size="sm" onClick={readAgain}>Try again</KitButton>} />;
}
