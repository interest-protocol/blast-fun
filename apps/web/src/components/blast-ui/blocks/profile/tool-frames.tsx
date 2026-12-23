import type { ReactNode } from "react";
import { DataList } from "../../DataList.tsx";
import { PageTabs } from "../../PageTabs.tsx";

/** The tabs of the profile's own pages and what each list's two columns hold: one place for the pages and for the frames that load before them. */
export const HISTORY_TABS = ["coins", "wallets", "likes", "transactions"] as const;
export type HistoryTab = (typeof HISTORY_TABS)[number];
export const HISTORY_NAMES = { coins: "Coins", wallets: "Wallets", likes: "Likes", transactions: "Transactions" } as const;
export const HISTORY_COLUMNS = {
  coins: ["Coin", "Market cap · Since visit"], wallets: ["Wallet or profile", "Visited"],
  likes: ["Post", "Coin · Posted"], transactions: ["Coin", "Value · Amount"],
} as const;

export const PRESALE_TABS = ["backed", "created", "record", "saved"] as const;
export type PresaleTab = (typeof PRESALE_TABS)[number];
export const PRESALE_NAMES = { backed: "Backed", created: "Created", record: "Record", saved: "Following" } as const;
export const PRESALE_COLUMNS = {
  backed: ["Coin", "Value · Status"], created: ["Coin", "Filled · Status"],
  record: ["Coin", "Result · Paid"], saved: ["Coin", "Price · Status"],
} as const;

export const VESTING_TABS = ["receiving", "created", "history"] as const;
export type VestingTab = (typeof VESTING_TABS)[number];
export const VESTING_NAMES = { receiving: "Receiving", created: "Created", history: "History" } as const;
export const VESTING_COLUMNS = {
  receiving: ["Coin", "To claim · Total"], created: ["Coin", "Locked · Total"], history: ["Coin", "Amount · Paid"],
} as const;
/** Each vesting list's own name, also what its search is over. */
export const VESTING_LABELS = { receiving: "Vestings", created: "Vestings", history: "Vesting history" } as const;

export const INVITE_TABS = ["people", "payments"] as const;
export type InviteTab = (typeof INVITE_TABS)[number];
export const INVITE_NAMES = { people: "People", payments: "Payments" } as const;
export const INVITE_COLUMNS = { people: ["Person", "Joined"], payments: ["Coin", "Paid"] } as const;
export const INVITE_LABELS = { people: "People you invited", payments: "Referral payments" } as const;

/** A list with no row in it: still reading, or why it shows none. */
export function ListFrame({ label, columns, action, filter, empty }: Readonly<{
  /** What the list holds, "Presales": its name and what its search is over. */
  label: string;
  columns: readonly [string, string];
  action?: boolean;
  filter?: ReactNode;
  empty?: ReactNode;
}>) {
  return <DataList action={action} columns={columns} empty={empty} filter={filter} items={[]} itemKey={String} label={label}
    pending={!empty} row={() => null} search={{ placeholder: "Search " + label.toLowerCase() }} />;
}

/** History's tabs before its code or its account arrives. */
export function HistoryFrame({ tab = "transactions" }: Readonly<{ tab?: HistoryTab }>) {
  return <PageTabs group="history" label="History" names={HISTORY_NAMES} tab={tab} tabs={HISTORY_TABS}>
    <ListFrame action={tab !== "likes"} columns={HISTORY_COLUMNS[tab]} label={HISTORY_NAMES[tab]} />
  </PageTabs>;
}

export function PresalesFrame() {
  return <PageTabs group="presales" label="Your presales" names={PRESALE_NAMES} tab="backed" tabs={PRESALE_TABS}>
    <ListFrame action columns={PRESALE_COLUMNS.backed} label="Backed presales" />
  </PageTabs>;
}

/** Also what a wallet that cannot be read shows: `empty` says why. */
export function VestingFrame({ tab = "receiving", empty }: Readonly<{ tab?: VestingTab; empty?: ReactNode }>) {
  return <PageTabs group="vesting" label="My vestings" names={VESTING_NAMES} tab={tab} tabs={VESTING_TABS}>
    <ListFrame action={tab !== "created"} columns={VESTING_COLUMNS[tab]} empty={empty} label={VESTING_LABELS[tab]} />
  </PageTabs>;
}
