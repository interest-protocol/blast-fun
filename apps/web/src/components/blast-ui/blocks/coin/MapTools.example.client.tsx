"use client";

import { useState } from "react";
import { evidenceFixture, LINKED_DEV, LINKED_NAMES, LINKED_UNITS } from "./linked-holders.example-data.ts";
import { FilterNote, MapTools } from "./MapTools.tsx";
import { NO_FILTER } from "./map-view.ts";
import { mapTransfers } from "./wallet-layers.ts";

const links = evidenceFixture();
const rows = mapTransfers(links);
const nothing = () => undefined;

export function MapToolsExample({ wallet = false }: Readonly<{ wallet?: boolean }>) {
  const [filter, onFilter] = useState(NO_FILTER);
  return <MapTools links={links} units={LINKED_UNITS} names={LINKED_NAMES} dev={LINKED_DEV} rows={rows} wallet={wallet}
    filter={filter} onFilter={onFilter} target={{ kind: "all" }} onFind={nothing} />;
}

export function FilterNoteExample() {
  return <FilterNote shown={3} total={11} unsized={2} what="links" onReset={nothing} />;
}
