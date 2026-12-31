"use client";

import clsx from "clsx";
import { memo } from "react";

import { ChevronIcon } from "../../../Icons.tsx";
import { Checkbox } from "../../../kit/Checkbox.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { usePress } from "../../../kit/MainAction.tsx";
import { VerifiedMark } from "../../../kit/Tag.tsx";
import { Tile } from "../../../kit/Tile.tsx";
import { TransactionForm, type TransactionFormProps } from "../../../kit/TransactionForm.tsx";
import { SkeletonBox, SkeletonRows, SkeletonText } from "../../../Skeleton.tsx";
import { verifiedText } from "../../../verified-text.ts";
import { HoldingLink, type OpenHolding } from "./HoldingLink.tsx";
import styles from "./SellAllForm.module.css";

/** One coin and what it brings. */
export type SellAllLine = Readonly<{
  /** The coin type. */
  key: string;
  symbol: string;
  name: string;
  logo: string | null;
  /** Our coin list's check or the team's, as on every other list. */
  verified?: boolean;
  verifiedCommunity?: boolean;
  /** Null: it cannot be sold, so its row has no tick. */
  picked: boolean | null;
  /** "1,181 SUI"; null while it is read. */
  gets: string | null;
  /** Under it: its dollars, a price impact, or why it stays. Alone when it cannot be sold. */
  note: string | null;
  tone?: "warn" | "down";
  /** Its page, where the trader finds out more: what it gets and its note then lead there, beside the tick. */
  href?: string;
  presaleId?: string | null;
}>;

export type SellAllFormProps = Readonly<{
  sold: readonly SellAllLine[];
  kept: readonly SellAllLine[];
  /** The prices that decide which coins sell are being read. */
  loading: boolean;
  onPick: (key: string, picked: boolean) => void;
  /** The coins whose value nobody knows: none is ticked unless the trader does it, one by one or all at once. */
  unknown?: Readonly<{ keys: readonly string[]; picked: boolean; onPick: (picked: boolean) => void }>;
  /** In the phone sheet, which has its own padding. */
  phone?: boolean;
  onOpenCoin?: OpenHolding;
}> & Pick<TransactionFormProps, "action" | "facts" | "waiting" | "error" | "notice" | "locked">;

/** Every coin the trader could sell, ticked or not, over what they get for the ticked ones. */
export function SellAllForm({ sold, kept, loading, onPick, unknown, phone = false, facts, locked, onOpenCoin, ...form }: SellAllFormProps) {
  const row = ({ key, ...line }: SellAllLine) => <Row {...line} id={key} key={key} locked={locked} onOpenCoin={onOpenCoin} onPick={onPick} />;
  return (
    <div className={clsx(styles.page, phone && styles.phone)}>
      {loading ? <SkeletonRows className={styles.list} count={Math.min(sold.length + kept.length, 8)} label="Reading prices" rowClassName={styles.waiting}><CoinWait /></SkeletonRows> : (
        <ul aria-label="Coins to sell" className={styles.list}>
          {sold.map(row)}
          {kept.length > 0 || unknown?.keys.length ? (
            <li className={styles.group}>
              {kept.length > 0 ? "Kept" : null}
              {unknown?.keys.length ? <span className={styles.unknown}><UnknownPick {...unknown} locked={locked} /></span> : null}
            </li>
          ) : null}
          {kept.map(row)}
        </ul>
      )}
      <div className={styles.foot} data-toast-clear="">
        <TransactionForm aria-label="Sell all" facts={facts} locked={locked} {...form} />
      </div>
    </div>
  );
}

/** A press does nothing if the coins it names changed since it began: a price that comes in before it lifts can turn "Clear 1" into "Select 2". */
function UnknownPick({ keys, picked, onPick, locked }: NonNullable<SellAllFormProps["unknown"]> & Pick<SellAllFormProps, "locked">) {
  const press = usePress(locked ? null : { kind: "trade", run: () => onPick(!picked) }, { asPressed: true, terms: keys.join() });
  return <KitButton {...press} disabled={locked} size="xs" variant="text">{picked ? "Clear" : "Select"} {keys.length} with unknown value</KitButton>;
}

type RowProps = Readonly<{ id: string }> & Omit<SellAllLine, "key"> & Pick<SellAllFormProps, "locked" | "onOpenCoin" | "onPick">;

/** Prices come one by one, and a wallet can hold hundreds of coins: only the row whose words changed is drawn again. */
const Row = memo(function Row({ id, locked, onOpenCoin, onPick, href, ...rest }: RowProps) {
  const line = { ...rest, key: id };
  // A link can't stand inside the tick's button.
  if (href && rest.picked !== null) return (
    <li className={styles.linked}>
      <Checkbox checked={rest.picked} disabled={locked} look="row" onCheckedChange={(picked) => onPick(id, picked)}><span className={styles.coin}><CoinName line={line} /></span></Checkbox>
      <HoldingLink className={styles.open} coin={line} href={href} onOpenCoin={onOpenCoin}><CoinGets line={line} opens /></HoldingLink>
    </li>
  );
  const coin = <span className={styles.coin} data-kept={rest.picked ? undefined : ""}><CoinName line={line} /><CoinGets line={line} /></span>;
  return (
    <li>
      {rest.picked === null
        ? <div className={styles.stuck}>{coin}</div>
        : <Checkbox checked={rest.picked} disabled={locked} look="row" onCheckedChange={(picked) => onPick(id, picked)}>{coin}</Checkbox>}
    </li>
  );
});

function CoinName({ line }: Readonly<{ line: SellAllLine }>) {
  const { symbol, name, logo } = line;
  return (
    <>
      <Tile decorative size="sm" src={logo} symbol={symbol} toneKey={line.key} />
      <span className={styles.name}><b>{symbol}{verifiedText(line) ? <> <VerifiedMark community={line.verifiedCommunity} /></> : null}</b>{name.toLowerCase() === symbol.toLowerCase() ? null : <span>{name}</span>}</span>
    </>
  );
}

function CoinGets({ line: { symbol, picked, gets, note, tone }, opens = false }: Readonly<{ line: SellAllLine; opens?: boolean }>) {
  return (
    <span className={styles.gets}>
      {picked === null ? <b>{note}</b> : <>
        <b>{gets ?? <SkeletonText>0,000 SUI</SkeletonText>}</b>
        <span data-tone={tone}>{note ?? (gets === null ? <SkeletonText>$000.00</SkeletonText> : null)}{opens ? <><span className="vh">. Open {symbol}</span><ChevronIcon className={styles.chevron} strokeWidth={2} /></> : null}</span>
      </>}
    </span>
  );
}

function CoinWait() {
  return (
    <span className={styles.coin}>
      <SkeletonBox className={styles.tile} />
      <span className={styles.name}><b><SkeletonText>COIN</SkeletonText></b><span><SkeletonText>Coin name</SkeletonText></span></span>
      <span className={styles.gets}><b><SkeletonText>0,000 SUI</SkeletonText></b><span><SkeletonText>$000.00</SkeletonText></span></span>
    </span>
  );
}
