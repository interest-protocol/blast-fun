"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import styles from "#web/components/blast-ui/blocks/airdrop/Airdrop.module.css";
import { AlertCircleIcon } from "#web/components/blast-ui/Icons.tsx";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { browserMarketDependencies } from "#web/components/launchpad/blast-infra-browser.ts";
import { CoinIdentity } from "#web/components/social/coins/CoinIdentity.tsx";
import type { WalletCoinView } from "#web/components/social/coins/coin-model.ts";
import { createMainnetClient } from "#web/components/social/sponsored-transaction.ts";
import type { DraftRow } from "#web/lib/airdrop/airdrop-model.ts";
import { ALL_HOLDERS_MAX, holderWallets, readCoinHolders, type CoinHolders, type HolderCount } from "#web/lib/airdrop/coin-holders.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { WalletCoinPicker } from "../_tools/WalletCoinPicker.tsx";

/** Holders older than this are read again before they fill the list. */
const FRESH_MS = 60_000;

type Fill = Readonly<{ count: HolderCount; sender: string | null }>;

/** Fills the wallets from a coin's holders: the coin, then how many of its largest. */
export function HoldersFill({ sender, off, rows, onFill }: Readonly<{
  /** The wallet that sends, left out of the list; null while signed out. */
  sender: string | null;
  /** The list is being paid, or the sending wallet is not known yet. */
  off: boolean;
  rows: readonly DraftRow[];
  /** One address to a line, as a file brings them; false when the list took none. */
  onFill: (list: string) => boolean;
}>) {
  const hidden = useShellPrefs().amountsHidden;
  const queries = useAppQueryClient();
  const [open, setOpen] = useState(false);
  const [coin, setCoin] = useState<WalletCoinView | null>(null);
  const [filled, setFilled] = useState<Fill & { wallets: readonly string[] } | null>(null);
  const [filling, setFilling] = useState<Fill | null>(null);
  const [failed, setFailed] = useState<HolderCount | null>(null);
  // The wallets of the last press only, and never into a list that is being paid or for another sender.
  const press = useRef(0);
  useEffect(() => () => { press.current += 1; }, [off, sender]);
  const read = {
    queryKey: ["blast", "public", "airdrop-holders", coin?.coinType],
    queryFn: () => readCoinHolders(coin!.coinType, browserMarketDependencies(null)),
    staleTime: FRESH_MS,
    retry: 1,
  };
  const holders = useQuery({ ...read, enabled: coin !== null, refetchOnWindowFocus: false }, queries);

  async function fill(count: HolderCount) {
    const mine = (press.current += 1);
    const now = { count, sender };
    setFilling(now);
    setFailed(null);
    try {
      const known = await queries.fetchQuery(read);
      const wallets = known ? await holderWallets(known, count, sender, browserMarketDependencies(null), createMainnetClient(), () => press.current === mine) : [];
      if (press.current === mine) {
        if (onFill(wallets.join("\n"))) setFilled({ ...now, wallets });
        else setFailed(count);
      }
    } catch {
      if (press.current === mine) setFailed(count);
    }
    setFilling((last) => (last === now ? null : last));
  }
  function choose(next: WalletCoinView) {
    press.current += 1;
    setCoin(next);
    setFilled(null);
    setFilling(null);
    setFailed(null);
  }

  const reading = (coin !== null && holders.isPending) || filling !== null;
  const broken = failed !== null || holders.isError;
  // The count stays marked only while the list is still the one it filled.
  const kept = filled && filled.sender === sender && rows.length === filled.wallets.length && rows.every((row, at) => row.address === filled.wallets[at]) ? filled : null;
  const again = () => void (failed ? fill(failed) : holders.refetch());
  return (
    <div className={styles.holders}>
      <DisclosureButton
        aria-haspopup="dialog"
        aria-label={coin ? `Change holders' coin, ${coin.symbol}` : "Fill from a coin’s holders"}
        variant="field"
        disabled={off}
        onClick={() => setOpen(true)}
        type="button"
      >
        {coin ? <span className={styles.holdersCoin}><CoinIdentity coin={coin} compact /><span>holders</span></span> : <span>Fill from a coin’s holders</span>}
      </DisclosureButton>
      <Seg<HolderCount | "">
        aria-label="How many holders"
        className={styles.holderCount}
        disabled={off || !holders.data}
        fit
        size="lg"
        items={countItems(holders.data ?? null, coin?.symbol ?? "")}
        onRepick={(count) => { if (count) void fill(count); }}
        onValueChange={(count) => { if (count) void fill(count); }}
        value={filling?.count ?? kept?.count ?? ""}
      />
      <p className={styles.holdersNote} data-tone={!reading && (broken || holders.data === null) ? "warn" : undefined} role="status">
        {reading ? <SkeletonLine label="Reading holders" status={false} /> : broken ? (
          <><AlertCircleIcon aria-hidden="true" />Holders could not load.<KitButton disabled={off} onClick={again} size="xs" type="button" variant="text">Retry</KitButton></>
        ) : noteText(coin, holders.data, kept, sender !== null)}
      </p>
      <WalletCoinPicker open={open} onClose={() => setOpen(false)} owner={sender} current={coin} hidden={hidden} onChoose={choose} />
    </div>
  );
}

function noteText(coin: WalletCoinView | null, holders: CoinHolders | null | undefined, kept: Readonly<{ count: HolderCount; wallets: readonly string[] }> | null, signedIn: boolean): string {
  if (coin && holders === null) return `No holder list for ${coin.symbol}. Choose another coin.`;
  const left = signedIn ? "Pools, Blast’s wallets and yours are left out." : "Pools and Blast’s wallets are left out.";
  if (kept && kept.count !== "all" && kept.wallets.length < Number(kept.count)) return `Only ${kept.wallets.length} fit. ${left}`;
  if (!coin) return `Optional. ${left}`;
  if (!holders?.total) return left;
  return `${holders.total.toLocaleString("en-US")} ${holders.total === 1 ? "holder" : "holders"}. ${left}`;
}

/** Each count, off with its reason when the coin has fewer holders or nobody can list them all. */
function countItems(holders: CoinHolders | null, symbol: string) {
  const top = (count: "50" | "100") => {
    const short = holders !== null && holders.largest.length < Number(count);
    return { value: count, label: `Top ${count}`, ...(short && { disabled: true, title: `${symbol} has only ${holders.largest.length} holders` }) };
  };
  return [top("50"), top("100"), { value: "all" as const, label: "All", ...allOff(holders, symbol) }];
}

function allOff(holders: CoinHolders | null, symbol: string) {
  if (!holders) return {};
  if (holders.total === null) return { disabled: true, title: `Only the largest holders of ${symbol} are known` };
  if (holders.total > ALL_HOLDERS_MAX) return { disabled: true, title: `All fills up to ${ALL_HOLDERS_MAX.toLocaleString("en-US")} holders` };
  return {};
}
