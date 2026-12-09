"use client";

import { useRef, useState } from "react";
import type { Menu } from "@base-ui/react/menu";

import { BlastMenu, BlastMenuItem, BlastMenuRadioGroup, BlastMenuTrigger } from "./BlastMenu.tsx";
import { DisclosureButton } from "./Button.tsx";
import { PlusIcon } from "./Icons.tsx";
import { accountMenuPlacement } from "./menu-placement.ts";
import { usePhoneLayout } from "./use-shell-prefs.ts";

import { AccountRow, ProviderMark } from "#web/components/social/AccountSwitchItems.tsx";
import { walletValue, type RowValue } from "#web/components/social/account-wallets.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import frameStyles from "./WalletMenuFrame.module.css";
import walletStyles from "#web/components/social/HomeWalletSwitcher.module.css";

/** Sample wallets for the catalog only; the X wallet is a Privy embedded wallet. */
const X_WALLET = "0x7a3f0c21e9b4d5a6f1c2b3a4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2e147";
const SLUSH_WALLET = "0xce40263c426e4f8a7f7a0fd8b31051fc79fbc2daba326e274f7e42ab9fdde147";
const NIGHTLY_WALLET = "0x12ab9f0352c4e1d7a8b6c5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a9b8c7d69f03";
const NAMED_WALLET = "0x5be1c0a9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a3b2c1d0e9f8a7b6c5d4e3a2b1";

/** `suiName` seeds the row's SuiNS lookup, so the catalog shows a named row without a network call. */
type FixtureRow = Readonly<{ value: RowValue; name: string; address?: string; disconnect?: boolean; suiName?: string }>;

const X: FixtureRow = { value: "privy", name: "X", address: X_WALLET };
const SLUSH: FixtureRow = { value: walletValue(SLUSH_WALLET), name: "Slush", address: SLUSH_WALLET };
const SLUSH_LIVE: FixtureRow = { ...SLUSH, disconnect: true };
const NIGHTLY: FixtureRow = { value: walletValue(NIGHTLY_WALLET), name: "Nightly", address: NIGHTLY_WALLET };
const NAMED_LIVE: FixtureRow = {
  value: walletValue(NAMED_WALLET),
  name: "Slush",
  address: NAMED_WALLET,
  disconnect: true,
  suiName: "the-longest-callsign-on-the-whole-board.sui",
};

/** The catalog's states: rows, the active row, a pending switch, and the one action at the bottom. */
const STATES = {
  "x-only": { rows: [X], active: X.value, pending: null, action: "connect" },
  "x-active": { rows: [X, SLUSH, NIGHTLY], active: X.value, pending: null, action: "connect" },
  "slush-active": { rows: [X, SLUSH_LIVE, NIGHTLY], active: SLUSH.value, pending: null, action: "connect" },
  switching: { rows: [X, SLUSH], active: X.value, pending: SLUSH.value, action: "connect" },
  "wallet-only": { rows: [SLUSH_LIVE], active: SLUSH.value, pending: null, action: "add-account" },
  "long-name": { rows: [X, NAMED_LIVE, NIGHTLY], active: NAMED_LIVE.value, pending: null, action: "connect" },
} as const satisfies Record<string, Readonly<{ rows: readonly FixtureRow[]; active: RowValue; pending: RowValue | null; action: "connect" | "add-account" }>>;

export type WalletMenuState = keyof typeof STATES;

const nothing = () => undefined;

/** Home's Wallets menu with sample rows (catalog only): the same rows and controls as `HomeWalletSwitcher`, no session behind them. */
export function WalletMenuFrame({ state }: Readonly<{ state: WalletMenuState }>) {
  const { rows, active, pending: pendingValue, action } = STATES[state];
  const menu = useRef<Menu.Root.Actions>(null);
  const phone = usePhoneLayout();
  const current = rows.find((row: FixtureRow) => row.value === active);
  const client = useAppQueryClient();
  // Once, before the rows mount: their SuiNS lookups find a fresh answer and make no request.
  useState(() => {
    for (const row of rows as readonly FixtureRow[]) {
      if (row.suiName && row.address) client.setQueryData(queryKeys.suiName(row.address), row.suiName);
    }
    return null;
  });
  return (
    <div className={frameStyles.frame}>
      <div className={frameStyles.slot}>
        <BlastMenu actionsRef={menu} anchored={!phone} className={walletStyles.picker} label="Wallets" placement={accountMenuPlacement} surface="kit"
          trigger={(
            <BlastMenuTrigger aria-label="Wallets" className={walletStyles.trigger}
              render={<DisclosureButton leadingIcon={<ProviderMark name={current?.name ?? "Wallets"} />} size="chip">
                <span className={walletStyles.label}>{current?.name ?? "Wallets"}</span>
              </DisclosureButton>} />
          )}>
          <BlastMenuRadioGroup value={active}>
            {rows.map((row: FixtureRow) => (
              <AccountRow key={row.value} value={row.value} name={row.name} address={row.address} home pending={pendingValue !== null}
                pendingValue={pendingValue} onChoose={nothing} onDisconnect={row.disconnect ? nothing : undefined}
                disconnectSlot={rows.some((each: FixtureRow) => each.disconnect)} />
            ))}
          </BlastMenuRadioGroup>
          <BlastMenuItem className={`mm-i ${walletStyles.action}`} closeOnClick={false} onClick={nothing}>
            <PlusIcon /> {action === "connect" ? "Connect wallet" : "Add Blast account"}
          </BlastMenuItem>
        </BlastMenu>
      </div>
    </div>
  );
}
