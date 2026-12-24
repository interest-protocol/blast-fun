"use client";

import { BlastMenuRadioGroup } from "./BlastMenu.tsx";
import { sampleWallet } from "./example-coins.ts";
import { LinkWalletMenuItem } from "./LinkWalletMenuItem.tsx";
import { AccountRow } from "#web/components/social/AccountSwitchItems.tsx";
import { walletValue, type RowValue } from "#web/components/social/account-wallets.ts";
import walletStyles from "#web/components/social/HomeWalletSwitcher.module.css";

/** Sample wallets for the catalog only; the X wallet is a Privy embedded wallet. */
const X_WALLET = sampleWallet(0x7a3f);
const SLUSH_WALLET = sampleWallet(0x51a5);
const NIGHTLY_WALLET = sampleWallet(0x12ab);
const NAMED_WALLET = sampleWallet(0x5be1);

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

/** The catalog's states: rows, the active row and a pending switch. */
const STATES = {
  "x-receive": { rows: [{ ...X, address: undefined }, SLUSH_LIVE], active: SLUSH.value, pending: null },
  "x-only": { rows: [X], active: X.value, pending: null },
  many: { rows: [X, SLUSH_LIVE, NIGHTLY, { ...NAMED_LIVE, disconnect: false }], active: X.value, pending: null },
  paired: { rows: [X, SLUSH_LIVE], active: X.value, pending: null },
  "x-active": { rows: [X, SLUSH, NIGHTLY], active: X.value, pending: null },
  "slush-active": { rows: [X, SLUSH_LIVE, NIGHTLY], active: SLUSH.value, pending: null },
  switching: { rows: [X, SLUSH], active: X.value, pending: SLUSH.value },
  "wallet-only": { rows: [SLUSH_LIVE], active: SLUSH.value, pending: null },
  "long-name": { rows: [X, NAMED_LIVE, NIGHTLY], active: NAMED_LIVE.value, pending: null },
} as const satisfies Record<string, Readonly<{ rows: readonly FixtureRow[]; active: RowValue; pending: RowValue | null }>>;

export type WalletMenuState = keyof typeof STATES;

const nothing = () => undefined;

/** The account menu's wallets with sample rows (catalog only): the rows and controls `HomeWalletSwitcher` draws, no session behind them. */
export function WalletMenuFrame({ state, linking = false }: Readonly<{ state: WalletMenuState; linking?: boolean }>) {
  const { rows, active, pending: pendingValue } = STATES[state];
  const pending = pendingValue !== null;
  return (
    <div className={walletStyles.picker}>
      <BlastMenuRadioGroup value={active}>
        {rows.map((row: FixtureRow) => (
          <AccountRow key={row.value} value={row.value} name={row.name} address={row.address}
            xHandle={row.value === "privy" && state !== "x-only" ? "kai_on_x" : null} receiveAddress={row.value === "privy" ? X_WALLET : row.address} pending={pending}
            pendingValue={pendingValue} onChoose={nothing} onDisconnect={row.disconnect ? nothing : undefined}
            disconnectSlot={rows.some((each: FixtureRow) => each.disconnect)} knownSuiName={row.suiName ?? null} />
        ))}
      </BlastMenuRadioGroup>
      <LinkWalletMenuItem classes={walletStyles} pending={pending || linking} onLink={nothing} />
    </div>
  );
}
