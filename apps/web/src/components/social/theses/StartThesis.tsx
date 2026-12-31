"use client";

import { useContext, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { HOME_DEFAULT_WINDOW } from "@blast/core/modules/social/contracts/home.ts";
import { localTime } from "@blast/core/web/format.ts";
import { personName } from "@blast/core/lib/format.ts";
import type { PortfolioCoin } from "@blast/core/modules/social/contracts/portfolio.ts";
import type { PostFrame } from "#web/components/blast-ui/blocks/home/posts/PostParts.tsx";
import { WriteThesis } from "#web/components/blast-ui/blocks/home/posts/WriteThesis.tsx";
import { HeldCoinList } from "#web/components/blast-ui/blocks/home/wallet/HeldCoinList.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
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
import { useOpenSignIn, useSocialViewer } from "../SignInGate.tsx";
import { SocialAccountContext } from "../use-social-account.ts";
import { openThesisPicker } from "./thesis-window.ts";
import { useThesisTurn, useViewerScope } from "./use-theses.ts";

const signedOut = async () => null;

/** What the wallet in use holds, as Home's own read of it stands: asking here costs no request. */
function useHoldings() {
  const { getAccessToken = signedOut } = useSocialViewer();
  const { address } = useHomeWalletIdentity();
  return useQuery({ ...portfolioQuery(getAccessToken, undefined, false, address), enabled: false }, useAppQueryClient());
}

/**
 * The line over Home's Theses feed: the window a buy opens, starting with the coins the viewer holds. A visitor signs in
 * first. Whether Blast lists those coins is only asked on the press, so who holds none of them meets a list that says so.
 */
export function StartThesis({ frame, grid }: Readonly<{ frame: PostFrame; grid?: boolean }>) {
  const viewer = useViewerScope();
  const { signedIn } = useSocialViewer();
  const account = useContext(SocialAccountContext)?.account;
  const signIn = useOpenSignIn();
  const holds = useHoldings().data?.coins?.some((coin) => coin.value_usd !== null) ?? false;
  const turn = useThesisTurn(holds);
  return <WriteThesis frame={frame} grid={grid}
    face={signedIn && account ? { name: personName(account), src: account.avatar_url ?? null, toneKey: account.callsign } : null}
    opensAt={turn && !turn.open ? localTime(turn.nextAtMs) : null}
    onWrite={() => signedIn ? openThesisPicker(viewer, ThesisCoins) : signIn()} />;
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
  const held = useHoldings();
  const holdings = held.data ?? null;
  const prices = usePortfolioPrices(holdings);
  const all = holdings?.coins;
  const market = useCoinReads(useMemo(() => new Set(all?.map(marketKey)), [all]), HOME_DEFAULT_WINDOW, true);
  const open = new Set(market.coins.filter((coin) => coin.lifecycle === "migrated").map(homeCoinKey));
  const coins = (all ?? []).filter((coin) => open.has(marketKey(coin))).flatMap((coin) => heldCoin(liveCoin(coin, priceOf(prices, coin))) ?? []);
  const rows = market.loading || (!holdings && !held.isError) ? null : heldCoins(coins, query);
  const failed = coins.length === 0 && (held.isError || market.retries.length > 0);

  function pick(key: string) {
    const coin = coins.find((held) => held.key === key);
    if (coin) onPick(coin);
  }
  function readAgain() {
    if (held.isError) void held.refetch();
    for (const retry of market.retries) void retry();
  }

  return <HeldCoinList query={query} onQuery={setQuery} onPick={pick}
    rows={rows?.map((coin) => heldCoinRow(coin, amountsHidden, "Write a thesis")) ?? null}
    note={heldCoinNote(rows, coins.length > 0, failed ? "Your coins couldn’t load" : "None of your coins can have a thesis yet")}
    emptyAction={failed && <KitButton onClick={readAgain} size="lg">Retry</KitButton>} />;
}
