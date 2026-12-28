"use client";

import { useState } from "react";
import { Chip } from "../../kit/Chip.tsx";
import { IconButton } from "../../kit/IconButton.tsx";
import { FieldBox, FieldBoxInput } from "../../kit/Field.tsx";
import { SEARCH_KEYBOARD } from "../../kit/search-keyboard.ts";
import { SelectField } from "../../kit/FormFields.tsx";
import toolbar from "../../kit/Toolbar.module.css";
import { CloseIcon, SearchIcon } from "../../Icons.tsx";
import { UnderlineTabs } from "../../kit/UnderlineTabs.tsx";
import styles from "./VestingList.module.css";

const tabs = ["All", "Next 7d", "Canceled"] as const;
const locks = ["All", "Irrevocable", "Cancelable"] as const;
export type VestingTab = typeof tabs[number];
export type LockFilter = typeof locks[number];

export function VestingFilters({ tab, lock, dev, query, counts, more, onTab, onLock, onDev, onSearch }: Readonly<{
  tab: VestingTab; lock: LockFilter; dev: boolean; query: string; more: boolean;
  counts: Record<VestingTab, number> | undefined; onTab: (tab: VestingTab) => void; onLock: (lock: LockFilter) => void;
  onDev: (dev: boolean) => void; onSearch: (query: string) => void;
}>) {
  const [draft, setDraft] = useState(query);
  // As wide as one digit, so the tabs stand still when the counts come.
  const count = (value: VestingTab) => !counts ? "‒" : counts[value] > 999 ? "999+" : counts[value] + (more ? "+" : "");
  return <div className={styles.filters}>
    <UnderlineTabs label="Schedule filter" tabs={tabs} tab={tab} onTab={onTab}
      names={{ All: "All · " + count("All"), "Next 7d": "Next 7d · " + count("Next 7d"), Canceled: "Canceled · " + count("Canceled") }} />
    <form role="search" className={styles.search} onSubmit={event => {
      event.preventDefault();
      onSearch(draft.trim());
    }}>
      <FieldBox element="div" size="md" className={toolbar.control}>
        <IconButton type="submit" aria-label="Search vestings" square><SearchIcon /></IconButton>
        <FieldBoxInput {...SEARCH_KEYBOARD} aria-label="Ticker, coin type, wallet or schedule ID" placeholder="Search"
          value={draft} onChange={event => setDraft(event.currentTarget.value)} maxLength={512} enterKeyHint="search" />
        {(draft || query) && <IconButton type="button" aria-label="Clear search" square
          onClick={() => { setDraft(""); onSearch(""); }}><CloseIcon size={18} /></IconButton>}
      </FieldBox>
    </form>
    <div className={styles.options}>
      <SelectField aria-label="Lock type" variant="toolbar" disabled={tab === "Canceled"} value={lock}
        onChange={event => onLock(locks.find(item => item === event.target.value) ?? "All")}>
        {locks.map(value => <option key={value} value={value}>{value === "All" ? "Any lock" : value}</option>)}
      </SelectField>
      <Chip className={toolbar.filter} pressed={dev} aria-label="DEV as creator or recipient" onClick={() => onDev(!dev)}>DEV</Chip>
    </div>
  </div>;
}
