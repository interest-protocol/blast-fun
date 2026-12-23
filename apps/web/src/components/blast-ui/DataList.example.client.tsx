"use client";

import { useState } from "react";
import { DataList, DataRow, ListSwitch, MissingRows, NoMatches, RowGain, RowTime, type DataRowProps } from "./DataList.tsx";
import { EmptyState } from "./EmptyState.tsx";
import { IconButton } from "./kit/IconButton.tsx";
import { Tile } from "./kit/Tile.tsx";
import { ShareIcon } from "./blocks/profile/identity-actions.tsx";

const VIEWS = [{ value: "all", label: "All" }, { value: "Bought", label: "Bought" }, { value: "Sold", label: "Sold" }] as const;
type View = (typeof VIEWS)[number]["value"];

export type ExampleRow = Readonly<{ id: string }> & Pick<DataRowProps, "name" | "verified" | "tag" | "value" | "note" | "noteTone"> & Readonly<{ minutesAgo: number; gain?: Readonly<{ usd: string; pct: string }> }>;

const NOW = Date.UTC(2026, 11, 23, 12);

/** Search, one switch and rows, as every list of coins, trades and wallets draws them. */
export function ExampleList({ rows, pending = false, missing = false }: Readonly<{ rows: readonly ExampleRow[]; pending?: boolean; missing?: boolean }>) {
  const [view, setView] = useState<View>("all");
  const [query, setQuery] = useState("");
  const shown = rows.filter(row => (view === "all" || row.tag?.text === view) && row.name.toLowerCase().includes(query.toLowerCase()));
  return <DataList action label="Trades" columns={["Coin", "Amount · PnL"]} items={shown} itemKey={row => row.id} pending={pending}
    search={{ placeholder: "Search trades", value: query, onChange: pending ? undefined : setQuery }}
    filter={<ListSwitch aria-label="Trades shown" items={VIEWS} value={view} onValueChange={setView} />}
    empty={rows.length ? <NoMatches what="trades" onClear={query ? () => setQuery("") : undefined} /> : <EmptyState compact title="No trades yet" />}
    end={missing ? <MissingRows retry={() => {}} /> : undefined}
    row={({ id, gain, minutesAgo, ...row }) => <DataRow {...row} sub={<RowTime at={NOW - minutesAgo * 60_000} now={NOW} />} note={gain ? <RowGain {...gain} /> : row.note} action={<IconButton aria-label={"PnL card for " + row.name} hit size="sm"><ShareIcon /></IconButton>}
      copy={{ value: "0x" + id.repeat(32) + "::coin::" + row.name, label: "Copy the " + row.name + " coin address" }}
      mark={<Tile decorative symbol={row.name} toneKey={id} />} onOpen={() => {}} />} />;
}
