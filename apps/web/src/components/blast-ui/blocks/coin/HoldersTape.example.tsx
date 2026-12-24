import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { HoldersExample } from "./HoldersTape.example.client.tsx";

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

const profile = {
  ...holder,
  actor: { type: "account", callsign: "Jose", path: "/@Jose", display_name: null, avatar_url: null, x_handle: null, verified: false },
  holder_wallet: "0x" + "b".repeat(64),
  basis_usd: "27200.00", value_usd: "40800.00", pnl_usd: "13600.00", pnl_multiple: "1.5000",
} as const;

const examples: KitExample[] = [
  { id: "coin-holders-signals", title: "Tagged and untagged positions", frame: "both", render: () => <HoldersExample
    decimals={9} symbol="NOGAS" supply={{ atoms: "1000000000000000000", decimals: 9 }} tags={new Map([[profile.holder_wallet, new Map([["smart-money", { at: 0 }]])]])}
    holders={[{ ...profile, balance: "142001842123456789", share_bps: 1420 }, { ...holder, balance: "50000000123456789" }]} /> },
  { id: "coin-holders", title: "Accounted position", frame: "both", render: () => <HoldersExample supply={{ atoms: "1000000000", decimals: 0 }} holders={[holder]} /> },
  { id: "coin-holders-vested", title: "Locked recipient", frame: "both", render: () => <HoldersExample vested={holder.actor.address} tags={new Map([[holder.actor.address, new Map([["smart-money", { at: 0 }], ["whale", { at: 1766000000000, reasons: { whale: [{ rule: "trade_usd", value: "12400.5", cutoff: "10000" }] } }], ["sniper", { at: 1765000000000 }]])]])} holders={[holder]} /> },
  { id: "coin-holders-services", title: "Service wallets tagged among positions", frame: "both", render: () => <HoldersExample
    decimals={9} symbol="NOGAS" supply={{ atoms: "1000000000000000000", decimals: 9 }}
    holders={[
      { ...holder, actor: { type: "address", address: `0x${"0".repeat(60)}dead`, short: "0x0000…dead" }, balance: "410000000000000000", share_bps: 4100, service: { kind: "service", name: "Burn address" } },
      { ...profile, balance: "142001842123456789", share_bps: 1420 },
      { ...holder, actor: { type: "address", address: `0x${"c".repeat(64)}`, short: "0xcccc…cccc" }, balance: "30000000000000000", share_bps: 300, service: { kind: "gas_station", name: "Shinami gas station" } },
    ]} /> },
  { id: "coin-holders-stale", title: "Previous snapshot", frame: "both", render: () => <HoldersExample supply={{ atoms: "1000000000", decimals: 0 }} holders={[holder]} stale /> },
  { id: "coin-holders-empty", title: "No holders", frame: "both", render: () => <HoldersExample holders={[]} /> },
];

export default examples;
