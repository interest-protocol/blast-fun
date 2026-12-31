"use client";

import { useState, type ReactNode } from "react";
import { shortAddress } from "@blast/core/web/format.ts";
import { DataList } from "../../DataList.tsx";
import { ChevronDownIcon, SearchIcon, WalletIcon } from "../../Icons.tsx";
import { EmptyState } from "../../EmptyState.tsx";
import { BoardAction } from "../../kit/BoardAction.tsx";
import { CopyControl } from "../../kit/CopyControl.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { KitWindow, KitWindowPopup } from "../../kit/KitWindow.tsx";
import { SkeletonText } from "../../Skeleton.tsx";
import { pnlFigure } from "./pnl-model.ts";
import styles from "./ProfileWallets.module.css";

export type WalletLine = Readonly<{ address: string; total: string | null; pending?: boolean }>;

function Total({ total, pending }: Pick<WalletLine, "total" | "pending">) {
  if (pending) return <span className={styles.total}><SkeletonText>+$00.0K</SkeletonText></span>;
  const { text, tone } = pnlFigure(total, false, true);
  return total === null ? null : <span className={styles.total} data-tone={tone ?? undefined}>{text}</span>;
}

/** Every wallet, with search: the same list as everything else on the page. */
function Picker({ addresses, row, open, onClose }: Readonly<{
  addresses: readonly string[]; row: (address: string) => ReactNode; open: boolean; onClose: () => void;
}>) {
  const [query, setQuery] = useState("");
  const term = query.toLowerCase().trim();
  return <KitWindow open={open} onOpenChange={next => { if (!next) onClose(); }}>
    <KitWindowPopup title={`${addresses.length} wallets`}>
      <DataList label="Wallets" columns={["Wallet", "PnL"]} items={addresses.filter(address => address.includes(term))} itemKey={address => address} row={row}
        search={{ placeholder: "Search wallets", value: query, onChange: setQuery }}
        empty={<EmptyState compact icon={<SearchIcon />} role="status" title="No matching wallets" />} />
    </KitWindowPopup>
  </KitWindow>;
}

/**
 * The wallets behind a profile, on the line of its counts: one is an address to copy, several are
 * counted here and listed by `ProfileWallets`. The line is there from the start, so the menu and the
 * buttons under it stay where they loaded.
 */
export function ProfileWalletLine({ addresses, pending = false, retry }: Readonly<{
  addresses: readonly string[];
  /** The wallets are still being read: the line holds their place. */
  pending?: boolean;
  /** They could not be read: the same line says so and tries again. */
  retry?: () => void;
}>) {
  const [address, ...others] = addresses;
  if (!address && !pending && !retry) return null;
  return <div aria-label="Wallet" className={styles.one} role="group">
    <WalletIcon />
    {others.length ? <span>{addresses.length} wallets</span>
      : address ? <><span title={address}>{shortAddress(address)}</span><CopyControl aria-label="Copy the full address" size="row" value={address} /></>
      : pending ? <SkeletonText>0x0000…0000</SkeletonText>
      : <><span>Wallets could not load</span><KitButton onClick={retry} size="xs" variant="text">Try again</KitButton></>}
  </div>;
}

/**
 * Several wallets, in the open, each with what it made. A press shows the whole page for that
 * wallet, and any number fits the picker. One wallet has nothing to choose.
 */
export function ProfileWallets({ addresses, lead, selected, onSelect, hidden = false, row }: Readonly<{
  addresses: readonly string[];
  /** The first few, and the chosen one, with their results. */
  lead: readonly WalletLine[];
  selected: string;
  onSelect: (address: string) => void;
  hidden?: boolean;
  /** One wallet in the picker, which reads its own result. */
  row: (address: string, choose: () => void) => ReactNode;
}>) {
  const [open, setOpen] = useState(false);
  if (addresses.length < 2) return null;
  const choose = (address: string) => { onSelect(address); setOpen(false); };
  const more = addresses.length - lead.length;
  // The phone's one row of chips keeps the chosen wallet in view, or the first.
  const kept = selected || lead[0]?.address;
  return <section aria-label="Wallets" className={styles.wallets}>
    <div className={styles.lines}>
      <div className={styles.line} data-on={!selected || undefined}>
        <BoardAction aria-pressed={!selected} className={styles.pick} onClick={() => onSelect("")} surface="plain">All<span className={styles.full}> wallets</span></BoardAction>
      </div>
      {lead.map(({ address, total, pending }) => <div className={styles.line} data-on={selected === address || undefined} data-rest={address === kept ? undefined : ""} key={address}>
        <BoardAction aria-pressed={selected === address} className={styles.pick} onClick={() => onSelect(address)} surface="plain" title={address}>
          {shortAddress(address)}
        </BoardAction>
        <CopyControl aria-label={`Copy the full address ${shortAddress(address)}`} className={styles.copy} size="row" value={address} />
        {hidden ? null : <Total pending={pending} total={total} />}
      </div>)}
      <div className={styles.line} data-more={more > 0 ? "all" : "phone"}>
        <BoardAction aria-haspopup="dialog" className={styles.pick} onClick={() => setOpen(true)} surface="plain">
          <span className={styles.full}>{more} more</span><span className={styles.short}>{addresses.length - 1} more</span><ChevronDownIcon className="k-chd" />
        </BoardAction>
      </div>
    </div>
    <Picker addresses={addresses} onClose={() => setOpen(false)} open={open} row={address => row(address, () => choose(address))} />
  </section>;
}
