"use client";

import { useState } from "react";
import { shortAddress } from "@blast/core/web/format.ts";
import { DataRow } from "../../DataList.tsx";
import { AvatarBall } from "../../kit/AvatarBall.tsx";
import { ProfileWalletLine, ProfileWallets } from "./ProfileWallets.tsx";

const TOTALS = ["41200.40", "-820.10", "0.00", "18.20", null] as const;
const addressOf = (index: number) => "0x" + (index * 7919 + 4096).toString(16).padStart(4, "0").repeat(16);

/** The line beside the counts. */
export function ExampleAddress({ count, pending = false, failed = false }: Readonly<{ count: number; pending?: boolean; failed?: boolean }>) {
  return <ProfileWalletLine addresses={Array.from({ length: count }, (_, index) => addressOf(index))} pending={pending} retry={failed ? () => {} : undefined} />;
}

/** Any number of linked wallets; a press marks the one the page shows. */
export function ExampleWallets({ count, pending = false }: Readonly<{ count: number; pending?: boolean }>) {
  const [selected, select] = useState("");
  const addresses = Array.from({ length: count }, (_, index) => addressOf(index));
  const total = (address: string) => TOTALS[addresses.indexOf(address) % TOTALS.length]!;
  const first = addresses.slice(0, 3);
  const lead = !selected || first.includes(selected) ? first : [selected, ...first.slice(0, 2)];
  return <ProfileWallets addresses={addresses} lead={lead.map(address => ({ address, total: total(address), pending }))} onSelect={select} selected={selected}
    row={(address, choose) => <DataRow copy={{ value: address, label: "Copy the full address" }} mark={<AvatarBall decorative name={address} toneKey={address} />}
      name={shortAddress(address)} onSelect={choose} selected={address === selected} title={address} value={total(address) ?? "—"} />} />;
}
