"use client";

import { useState } from "react";
import { FilterSheet, SheetChoices, SheetFind } from "./FilterSheet.tsx";

const PROFIT = [{ value: "all", label: "All" }, { value: "profit", label: "In profit" }, { value: "loss", label: "At a loss" }];

export function FilterSheetExample() {
  const [profit, setProfit] = useState("profit"), [find, setFind] = useState("");
  return <FilterSheet title="Filter holders" done="Show holders" on={profit !== "all" || find !== ""} onClear={() => { setProfit("all"); setFind(""); }}>{() => <>
    <SheetFind label="Wallet" name="Find a wallet" find={find} onFind={setFind} />
    <SheetChoices label="Profit" options={PROFIT} value={profit} onPick={setProfit} />
  </>}</FilterSheet>;
}
