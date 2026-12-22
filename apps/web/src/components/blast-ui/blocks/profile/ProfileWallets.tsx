"use client";

import { useState, type ReactNode } from "react";
import { shortAddress } from "@blast/core/web/format.ts";
import { DataList } from "../../DataList.tsx";
import { SearchIcon, WalletIcon } from "../../Icons.tsx";
import { EmptyState } from "../../EmptyState.tsx";
import { BoardAction } from "../../kit/BoardAction.tsx";
import { CopyControl } from "../../kit/CopyControl.tsx";
import { ChevronDownIcon } from "../../kit/icons.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { KitDialogHeader, KitDialogPopup } from "../../kit/KitDialog.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup } from "../../kit/KitSheet.tsx";
import { SkeletonText } from "../../Skeleton.tsx";
import { usePhoneLayout } from "../../use-shell-prefs.ts";
import { pnlFigure } from "./pnl-model.ts";
import styles from "./ProfileWallets.module.css";

export type WalletLine = Readonly<{ address: string; total: string | null; pending?: boolean }>;

function Total({ total, pending }: Pick<WalletLine, "total" | "pending">) {
  if (pending) return <span className={styles.total}><SkeletonText>+$00.0K</SkeletonText></span>;
  const { text, tone } = pnlFigure(total, false, true);
  return total === null ? null : <span className={styles.total} data-tone={tone ?? undefined}>{text}</span>;
}

/** One wallet in the frame several stand in. */
function One({ children }: Readonly<{ children: ReactNode }>) {
  return <section aria-label="Wallet" className={styles.wallets}><div className={styles.lines}><div className={styles.line}>{children}</div></div></section>;
}

/** Every wallet, with search: the same list as everything else on the page. */
function Picker({ addresses, row, open, onClose }: Readonly<{
  addresses: readonly string[]; row: (address: string) => ReactNode; open: boolean; onClose: () => void;
}>) {
  const phone = usePhoneLayout();
  const Popup = phone ? KitSheetPopup : KitDialogPopup;
  const Heading = phone ? KitSheetHeader : KitDialogHeader;
  const [query, setQuery] = useState("");
  const term = query.toLowerCase().trim();
  return <KitSheet open={open} onOpenChange={next => { if (!next) onClose(); }}>
    <Popup>
      <Heading title={`${addresses.length} wallets`} />
      <DataList label="Wallets" columns={["Wallet", "PnL"]} items={addresses.filter(address => address.includes(term))} itemKey={address => address} row={row}
        search={{ placeholder: "Search wallets", value: query, onChange: setQuery }}
        empty={<EmptyState compact icon={<SearchIcon />} role="status" title="No matching wallets" />} />
    </Popup>
  </KitSheet>;
}

/**
 * The wallets behind a profile, in the open, each with what it made. One wallet is one address to
 * copy. With several, a press shows the whole page for that wallet, and any number fits the picker.
 */
export function ProfileWallets({ addresses, lead, selected, onSelect, hidden = false, pending = false, retry, row }: Readonly<{
  addresses: readonly string[];
  /** The wallets are still being read: one line holds their place. */
  pending?: boolean;
  /** They could not be read: the same line says so and tries again. */
  retry?: () => void;
  /** The first few, and the chosen one, with their results. */
  lead: readonly WalletLine[];
  selected: string;
  onSelect: (address: string) => void;
  hidden?: boolean;
  /** One wallet in the picker, which reads its own result. */
  row: (address: string, choose: () => void) => ReactNode;
}>) {
  const [open, setOpen] = useState(false);
  if (!addresses.length && pending) return <One><SkeletonText>0x0000…0000</SkeletonText></One>;
  if (!addresses.length) return retry ? <One><span>Wallets could not load</span><KitButton className={styles.retry} onClick={retry} size="xs" variant="text">Try again</KitButton></One> : null;
  if (addresses.length === 1) return <One>
    <WalletIcon /><span title={addresses[0]}>{shortAddress(addresses[0]!)}</span>
    <CopyControl aria-label="Copy the full address" className={styles.copy} size="row" value={addresses[0]!} />
  </One>;
  const choose = (address: string) => { onSelect(address); setOpen(false); };
  const more = addresses.length - lead.length;
  // The phone's one row of chips keeps the chosen wallet in view, or the first.
  const kept = selected || lead[0]?.address;
  return <section aria-label="Wallets" className={styles.wallets}>
    <h2>{addresses.length} wallets</h2>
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
          <span className={styles.full}>{more} more</span><span className={styles.short}>{addresses.length - 1} more</span><ChevronDownIcon />
        </BoardAction>
      </div>
    </div>
    <Picker addresses={addresses} onClose={() => setOpen(false)} open={open} row={address => row(address, () => choose(address))} />
  </section>;
}
