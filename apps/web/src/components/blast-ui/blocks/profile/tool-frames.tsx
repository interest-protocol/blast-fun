"use client";

import type { ReactNode } from "react";
import { DataList } from "../../DataList.tsx";
import { PageTabs } from "../../PageTabs.tsx";
import {
  HISTORY_COLUMNS, HISTORY_NAMES, HISTORY_TABS, PRESALE_COLUMNS, PRESALE_NAMES, PRESALE_TABS,
  VESTING_COLUMNS, VESTING_LABELS, VESTING_NAMES, VESTING_TABS, type HistoryTab, type VestingTab,
} from "./tool-tabs.ts";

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
