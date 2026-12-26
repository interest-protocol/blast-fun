"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import styles from "#web/components/blast-ui/blocks/airdrop/Airdrop.module.css";
import { AlertCircleIcon, InfoIcon } from "#web/components/blast-ui/Icons.tsx";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { KitPopover, KitPopoverPanel, KitPopoverTrigger } from "#web/components/blast-ui/kit/KitPopover.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";
import { browserMarketDependencies } from "#web/components/launchpad/blast-infra-browser.ts";
import { CoinIdentity } from "#web/components/social/coins/CoinIdentity.tsx";
import type { WalletCoinView } from "#web/components/social/coins/coin-model.ts";
import { createMainnetClient } from "#web/components/social/sponsored-transaction.ts";
import type { HoldersHold } from "#web/components/airdrop/send-action.ts";
import { walletOf, type AirdropMode, type DraftRow } from "#web/lib/airdrop/airdrop-model.ts";
import { ALL_HOLDERS_MAX, holderWallets, readCoinHolders, type CoinHolders, type HolderCount } from "#web/lib/airdrop/coin-holders.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { HolderCoinPicker } from "./HolderCoinPicker.tsx";

/** Holders older than this are read again before they fill the list. */
const FRESH_MS = 60_000;

/** `sender`: the wallet the list was made for and leaves out. One filled signed out is for the first wallet that signs in. */
type Filled = Readonly<{ coinType: string; count: HolderCount; sender: string | null; wallets: readonly string[] }>;
type MadeRow = Readonly<{ coinType: string; sender: string | null; address: string }>;

/** The chosen coin's holders, the list they last filled, and what Send waits for. */
export function useHoldersFill({ sender, off, rows, mode, onFill, onRemove }: Readonly<{
  /** The wallet that sends, left out of the list; null while signed out. */
  sender: string | null;
  /** The list is being paid, or the sending wallet is not known yet. */
  off: boolean;
  rows: readonly DraftRow[];
  mode: AirdropMode;
  /** One address to a line, as a file brings them; false when the list took none. */
  onFill: (list: string) => boolean;
  onRemove: (id: number) => void;
}>) {
  const queries = useAppQueryClient();
  const [coin, setCoin] = useState<WalletCoinView | null>(null);
  const [filled, setFilled] = useState<Filled | null>(null);
  const [filling, setFilling] = useState<Pick<Filled, "count" | "sender"> & Readonly<{ rows: readonly DraftRow[]; mode: AirdropMode }> | null>(null);
  const [failed, setFailed] = useState<HolderCount | null>(null);
  /** Everyone who holds it is left out. */
  const [nobody, setNobody] = useState(false);
  // The wallets of the last press only, and never over a list changed since, one that is being paid or for another sender.
  const press = useRef(0);
  useLayoutEffect(() => () => { press.current += 1; }, [mode, off, rows, sender]);
  /** The file read last. A fill pressed after it was chosen wins over it, and it over a fill still on its way. */
  const file = useRef(0);
  /** The rows any fill made: whose holder each is and who it was made for, for as long as it pays that address. Undo brings a row back as itself. */
  const [made, setMade] = useState<ReadonlyMap<number, MadeRow>>(new Map());
  const [unclaimed, setUnclaimed] = useState(false);
  if (sender && unclaimed) {
    setUnclaimed(false);
    setFilled((last) => last && { ...last, sender: last.sender ?? sender });
    setMade((before) => new Map([...before].map(([id, row]) => [id, { ...row, sender: row.sender ?? sender }])));
  }
  const latest = useRef(rows);
  // A list filled before sign-in can hold the wallet that signed in: it goes, once, so Undo can bring it back.
  const dropped = useRef(new Set<number>());
  useLayoutEffect(() => {
    latest.current = rows;
    const own = off || !sender ? undefined : rows.find((row) => {
      const mine = madeRow(made, row);
      return mine?.address === sender && mine.sender === sender && !dropped.current.has(row.id);
    });
    if (!own) return;
    dropped.current.add(own.id);
    onRemove(own.id);
  }, [made, off, onRemove, rows, sender]);
  const read = {
    queryKey: ["blast", "public", "airdrop-holders", coin?.coinType],
    queryFn: () => readCoinHolders(coin!.coinType, browserMarketDependencies(null)),
    staleTime: FRESH_MS,
    retry: 1,
  };
  const holders = useQuery({ ...read, enabled: coin !== null, refetchOnWindowFocus: false }, queries);

  async function fill(count: HolderCount) {
    const mine = (press.current += 1);
    const coinType = coin!.coinType;
    const now = { count, sender, rows, mode };
    file.current += 1;
    setFilling(now);
    setFailed(null);
    setNobody(false);
    try {
      const known = await queries.fetchQuery(read);
      const wallets = known ? await holderWallets(known, count, sender, browserMarketDependencies(null), createMainnetClient(), () => press.current === mine) : [];
      if (press.current === mine) {
        if (wallets.length === 0) setNobody(true);
        else if (onFill(wallets.join("\n"))) {
          setFilled({ coinType, count, sender, wallets });
          // `onFill` has drawn the list, so these are its rows.
          const now = latest.current.map((row) => [row.id, { coinType, sender, address: walletOf(row.address) }] as const);
          setMade((before) => new Map([...before, ...now]));
          setUnclaimed(sender === null);
        }
        else setFailed(count);
      }
    } catch {
      if (press.current === mine) setFailed(count);
    }
    setFilling((last) => (last === now ? null : last));
  }
  function loadFile(text: Promise<string>) {
    const mine = (file.current += 1);
    press.current += 1;
    setFilling(null);
    setFailed(null);
    setNobody(false);
    void text.then((list) => { if (file.current === mine) onFill(list); });
  }
  function choose(next: WalletCoinView) {
    press.current += 1;
    setCoin(next);
    setFilling(null);
    setFailed(null);
    setNobody(false);
  }
  // A change of the list by hand ends a fill, so Send waits only for one that can still replace the list.
  const pending = filling?.rows === rows && filling.sender === sender && filling.mode === mode ? filling.count : null;
  // Another coin was chosen since: its name stands over wallets that are not its holders. Or another wallet sends now: the
  // list leaves out the one before, who may hold the coin too.
  const others = rows.some((row) => {
    const from = madeRow(made, row);
    return from !== null && (from.coinType !== coin?.coinType || (sender !== null && from.sender !== sender));
  });
  const hold: HoldersHold = pending ? "filling" : others ? "other-list" : null;
  return {
    coin, choose, fill, loadFile, pending, hold, off,
    signedIn: sender !== null,
    listed: rows.some((row) => row.address !== ""),
    holders: holders.data,
    reading: (coin !== null && holders.isPending) || pending !== null,
    broken: failed !== null || holders.isError,
    nobody,
    kept: filled?.coinType === coin?.coinType ? keptFill(filled, sender, rows) : null,
    again: () => void (failed ? fill(failed) : holders.refetch()),
  };
}

/** What a fill made of this row, while it still pays the wallet the fill put there. */
function madeRow(made: ReadonlyMap<number, MadeRow>, row: DraftRow): MadeRow | null {
  const from = made.get(row.id);
  return from && from.address === walletOf(row.address) ? from : null;
}

/** The last fill, only while the list is still the one it filled. */
function keptFill(filled: Filled | null, sender: string | null, rows: readonly DraftRow[]): Filled | null {
  if (!filled || filled.sender !== sender) return null;
  const wallets = filled.wallets.filter((address) => address !== sender);
  return rows.length === wallets.length && rows.every((row, at) => row.address === wallets[at]) ? { ...filled, wallets } : null;
}

export type HoldersFillState = ReturnType<typeof useHoldersFill>;

/** Fills the wallets from a coin's holders: the coin, then how many of its largest. */
export function HoldersFill({ state }: Readonly<{ state: HoldersFillState }>) {
  const [open, setOpen] = useState(false);
  const { coin, choose, fill, off, pending, listed, holders, reading, broken, nobody, kept, again } = state;
  const pick = (count: HolderCount | "") => { if (count) void fill(count); };
  return (
    <div className={styles.holders}>
      <HoldersCoin coin={coin} off={off} onOpen={() => setOpen(true)} reading={reading} total={holders === null ? null : holders?.total ?? coin?.holders ?? null} />
      <Seg<HolderCount | "">
        aria-label="How many holders"
        className={styles.holderCount}
        disabled={off || !holders}
        fit
        size="lg"
        items={countItems(holders ?? null, coin?.symbol ?? "")}
        onRepick={pick}
        onValueChange={pick}
        value={pending ?? kept?.count ?? ""}
      />
      <HoldersNote broken={broken} listed={listed} off={off} onAgain={again} reading={reading} text={noteText(coin, holders, nobody, kept)} />
      <HolderCoinPicker open={open} onClose={() => setOpen(false)} current={coin} onChoose={choose} />
    </div>
  );
}

function HoldersCoin({ coin, off, onOpen, reading, total }: Readonly<{ coin: WalletCoinView | null; off: boolean; onOpen: () => void; reading: boolean; /** How many hold it, when known. */ total: number | null }>) {
  const count = total === null ? "holders" : `${total.toLocaleString("en-US")} ${total === 1 ? "holder" : "holders"}`;
  return (
    <DisclosureButton
      aria-haspopup="dialog"
      aria-label={coin ? `Change holders' coin, ${coin.symbol}` : "Fill from a coin’s holders"}
      variant="field"
      disabled={off}
      onClick={onOpen}
      type="button"
    >
      {coin ? <span className={styles.holdersCoin}><CoinIdentity coin={coin} compact />{reading ? <SkeletonLine label="Reading holders" status={false} /> : <span>{count}</span>}</span> : <span>Fill from a coin’s holders</span>}
    </DisclosureButton>
  );
}

/** What stands in the way; it takes no room while nothing does. Reading is only spoken: the coin shows it. */
function HoldersNote({ broken, listed, off, onAgain, reading, text }: Readonly<{ broken: boolean; /** Wallets stand below, from before. */ listed: boolean; off: boolean; onAgain: () => void; reading: boolean; text: string | null }>) {
  if (reading || (!broken && text === null)) return <p className={styles.holdersNote} data-idle role="status">{reading ? <span className="sr-only">Reading holders</span> : null}</p>;
  return (
    <p className={styles.holdersNote} role="status">
      <AlertCircleIcon aria-hidden="true" />
      {broken ? <>Holders could not load.{listed ? " Your list has not changed." : null}<KitButton disabled={off} onClick={onAgain} size="xs" type="button" variant="text">Retry</KitButton></> : text}
    </p>
  );
}

function noteText(coin: WalletCoinView | null, holders: CoinHolders | null | undefined, nobody: boolean, kept: Filled | null): string | null {
  if (coin && holders === null) return `No holder list for ${coin.symbol}. Choose another coin.`;
  if (nobody) return "No wallets to fill.";
  return kept && kept.count !== "all" && kept.wallets.length < Number(kept.count) ? `Only ${kept.wallets.length} could be filled.` : null;
}

/** Who a filled list leaves out, behind a tap. */
export function HoldersLeftOut({ state: { kept, signedIn } }: Readonly<{ state: HoldersFillState }>) {
  if (!kept) return null;
  return (
    <KitPopover>
      <KitPopoverTrigger render={<IconButton aria-label="Who is left out" hit size="xs" tone="muted"><InfoIcon /></IconButton>} />
      <KitPopoverPanel title="Left out">
        <p className={styles.leftOut}>{signedIn ? "Pools, known services and your wallet." : "Pools and known services."}{kept.count === "all" ? " An exchange’s wallet can still be in the list." : null}</p>
      </KitPopoverPanel>
    </KitPopover>
  );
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
