"use client";

import clsx from "clsx";
import { useRef, type ReactNode } from "react";
import type { Menu } from "@base-ui/react/menu";

import { BlastMenu, BlastMenuRadioGroup, BlastMenuTrigger } from "./BlastMenu.tsx";
import { DisclosureButton } from "./Button.tsx";
import { accountMenuPlacement } from "./menu-placement.ts";
import { usePhoneLayout } from "./use-shell-prefs.ts";

import { AccountIdentity } from "./blocks/home/AccountIdentity.tsx";
import { LinkWalletMenuItem } from "./LinkWalletMenuItem.tsx";
import { PendingWalletRow } from "./blocks/home/desktop/DesktopHeader.tsx";
import { AccountRow, ProviderMark } from "#web/components/social/AccountSwitchItems.tsx";
import { walletValue, type RowValue } from "#web/components/social/account-wallets.ts";
import frameStyles from "./WalletMenuFrame.module.css";
import walletStyles from "#web/components/social/HomeWalletSwitcher.module.css";

/** Sample wallets for the catalog only; the X wallet is a Privy embedded wallet. */
const X_WALLET = "0x7a3f0c21e9b4d5a6f1c2b3a4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2e147";
const SLUSH_WALLET = "0xce40263c426e4f8a7f7a0fd8b31051fc79fbc2daba326e274f7e42ab9fdd8888";
const NIGHTLY_WALLET = "0x12ab9f0352c4e1d7a8b6c5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a9b8c7d69f03";
const NAMED_WALLET = "0x5be1c0a9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a3b2c1d0e9f8a7b6c5d4e3a2b1";

/** `suiName` is the row's SuiNS name; rows without one show none. The catalog makes no name lookups. */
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
  "x-receive": { rows: [{ ...X, address: undefined }, SLUSH_LIVE], active: SLUSH.value, pending: null },
  "x-only": { rows: [X], active: X.value, pending: null },
  many: { rows: [X, SLUSH_LIVE, NIGHTLY, { ...NAMED_LIVE, disconnect: false }], active: X.value, pending: null },
  checking: { rows: [SLUSH_LIVE], active: SLUSH.value, pending: null },
  paired: { rows: [X, SLUSH_LIVE], active: X.value, pending: null },
  "x-active": { rows: [X, SLUSH, NIGHTLY], active: X.value, pending: null },
  "slush-active": { rows: [X, SLUSH_LIVE, NIGHTLY], active: SLUSH.value, pending: null },
  switching: { rows: [X, SLUSH], active: X.value, pending: SLUSH.value },
  "wallet-only": { rows: [SLUSH_LIVE], active: SLUSH.value, pending: null },
  "long-name": { rows: [X, NAMED_LIVE, NIGHTLY], active: NAMED_LIVE.value, pending: null },
} as const satisfies Record<string, Readonly<{ rows: readonly FixtureRow[]; active: RowValue; pending: RowValue | null }>>;

export type WalletMenuState = keyof typeof STATES;

const nothing = () => undefined;

/** Home's Wallets menu with sample rows (catalog only): the same rows and controls as `HomeWalletSwitcher`, no session behind them. */
export function WalletMenuFrame({ state, header = false, inline = false, action }: Readonly<{ state: WalletMenuState; header?: boolean; inline?: boolean; action?: (classes: typeof walletStyles) => ReactNode }>) {
  const { rows, active } = STATES[state];
  const menu = useRef<Menu.Root.Actions>(null);
  const phone = usePhoneLayout();
  const current = rows.find((row: FixtureRow) => row.value === active);
  const label = header && current?.address ? `…${current.address.slice(-4)}` : current?.name ?? "Wallets";
  if (inline) return (
    <div className={clsx(walletStyles.picker, walletStyles.inline)}><WalletRows state={state} action={action} inline /></div>
  );
  const picker = (
    <BlastMenu actionsRef={menu} anchored={!phone} className={walletStyles.picker} label="Wallets" placement={accountMenuPlacement} surface="kit"
      trigger={(
        <BlastMenuTrigger data-header-wallet={header ? "" : undefined} aria-label="Wallets" className={walletStyles.trigger}
          render={<DisclosureButton leadingIcon={<ProviderMark name={current?.name ?? "Wallets"} />} size="chip">
            <span className={walletStyles.label}>{label}</span>
          </DisclosureButton>} />
      )}>
      <AccountIdentity viewer={{ accountId: "kai", callsign: "kaimoreno", displayName: "Kai Moreno", avatarUrl: null, verified: state !== "wallet-only" && state !== "x-only" }} />
      <WalletRows state={state} action={action} />
    </BlastMenu>
  );
  if (header) return picker;
  return (
    <div className={frameStyles.frame}>
      <div className={frameStyles.slot}>{picker}</div>
    </div>
  );
}

function WalletRows({ state, action, inline }: Readonly<{ state: WalletMenuState; inline?: boolean; action?: (classes: typeof walletStyles) => ReactNode }>) {
  const { rows, active, pending: pendingValue } = STATES[state];
  return (
    <>
      {state === "checking" && <PendingWalletRow />}
      <BlastMenuRadioGroup value={active}>
        {rows.map((row: FixtureRow) => (
          <AccountRow key={row.value} value={row.value} name={row.name} address={row.address} home
            xHandle={row.value === "privy" && state !== "x-only" ? "kai_on_x" : null} receiveAddress={row.value === "privy" ? X_WALLET : row.address} pending={pendingValue !== null}
            pendingValue={pendingValue} onChoose={nothing} onDisconnect={row.disconnect ? nothing : undefined}
            disconnectSlot={rows.some((each: FixtureRow) => each.disconnect)} knownSuiName={row.suiName ?? null} />
        ))}
      </BlastMenuRadioGroup>
      {action?.(walletStyles) ?? <LinkWalletMenuItem home={walletStyles} inline={inline} pending={pendingValue !== null} onLink={nothing} />}
    </>
  );
}
