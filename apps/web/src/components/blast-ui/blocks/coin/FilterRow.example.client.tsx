"use client";

import { useState } from "react";
import { FilterChoices, FilterRow, FilterRule, FindPerson, PickMenu, RemoveFilter } from "./FilterRow.tsx";

const SIDES = [{ value: "both", label: "All" }, { value: "buy", label: "Buys" }, { value: "sell", label: "Sells" }];
const ORDERS = [{ value: "value", label: "Value" }, { value: "profit", label: "Profit" }];

export function FilterRowExample() {
  const [side, setSide] = useState("both"), [by, setBy] = useState("value"), [find, setFind] = useState(""), [hour, setHour] = useState(true);
  return <FilterRow label="Filter" tools={<><PickMenu label="Sort by" options={ORDERS} value={by} on={by !== "value"} onPick={setBy} /><FindPerson label="Find a trader" find={find} onFind={setFind} /></>}>
    <FilterChoices label="Buys or sells" options={SIDES} value={side} onPick={setSide} />
    {hour && <><FilterRule /><RemoveFilter onRemove={() => setHour(false)}>Last hour</RemoveFilter></>}
  </FilterRow>;
}
