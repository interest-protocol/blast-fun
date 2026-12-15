import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { LockedHolderExample } from "./HoldersTape.example.client.tsx";
import { HoldersTape } from "./HoldersTape.tsx";

export const holder = {
    actor: { type: "address", address: `0x${"a".repeat(64)}`, short: "0xaaaa…aaaa" },
    balance: "1000",
    share_bps: 500,
    value_usd: "1200.00",
    average_buy_usd: "0.0000482",
    average_entry_usd: "0.0000482",
    why: null,
    basis_usd: "400.00",
    basis_complete: true,
    pnl_usd: "800.00",
    pnl_multiple: "3.0000",
} as const;

const examples: KitExample[] = [
  { id: "coin-holders", title: "Accounted position", frame: "both", render: () => <HoldersTape supply={{ atoms: "1000000000", decimals: 0 }} holders={[holder]} nowMs={0} emptyNote="No holders reported." /> },
  { id: "coin-holders-vested", title: "Locked recipient", frame: "both", render: () => <LockedHolderExample address={holder.actor.address}><HoldersTape holders={[holder]} nowMs={0} emptyNote="No holders reported." /></LockedHolderExample> },
  { id: "coin-holders-stale", title: "Previous snapshot", frame: "both", render: () => <HoldersTape supply={{ atoms: "1000000000", decimals: 0 }} holders={[holder]} stale nowMs={0} emptyNote="No holders reported." /> },
  { id: "coin-holders-empty", title: "No holders", frame: "both", render: () => <HoldersTape holders={[]} nowMs={0} emptyNote="No holders reported." /> },
];

export default examples;
