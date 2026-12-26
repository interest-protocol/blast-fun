import type { KitExample } from "../../kit/catalog/example.ts";
import { sampleWallet } from "../../example-coins.ts";
import { WalletRowsDemo } from "./WalletRows.example.client.tsx";

const A = sampleWallet(0x7d2c);
const B = sampleWallet(0x1f8e);
const wallet = (id: number) => `0x${(id * 2_654_435_761).toString(16).padStart(64, "a").slice(-64)}`;
/** Realistic amounts: a few large holders, a long tail of small ones. */
const amount = (id: number) => (id % 17 === 0 ? "25000" : id % 5 === 0 ? "1250.5" : String(((id * 37) % 400) + 10));

const examples: KitExample[] = [
  { id: "airdrop-wallet-rows-empty", title: "One empty row to paste into", frame: "both",
    render: () => <WalletRowsDemo initial={[{ id: 0, address: "", amount: "" }]} amounts={false} /> },
  { id: "airdrop-wallet-rows-same", title: "Same amount: a repeat, a system address and a row to fix", frame: "both",
    render: () => <WalletRowsDemo initial={[{ id: 0, address: A, amount: "" }, { id: 1, address: B, amount: "" }, { id: 2, address: A, amount: "" }, { id: 3, address: `0x${"0".repeat(63)}2`, amount: "" }, { id: 4, address: "kai.sui", amount: "" }]} amounts={false} /> },
  { id: "airdrop-wallet-rows-amounts", title: "Amount per wallet: a long symbol and a missing amount", frame: "both",
    render: () => <WalletRowsDemo initial={[{ id: 0, address: A, amount: "1250.5" }, { id: 1, address: B, amount: "" }]} amounts unit="SUIPUMPMAXI" /> },
  { id: "airdrop-wallet-rows-undo", title: "A removed wallet with Undo", frame: "both",
    render: () => <WalletRowsDemo initial={[{ id: 0, address: A, amount: "" }]} amounts={false} undo="Wallet removed" /> },
  { id: "airdrop-wallet-rows-largest", title: "Amount per wallet, 12 rows: search and Largest first", frame: "both",
    render: () => <WalletRowsDemo initial={Array.from({ length: 12 }, (_, id) => ({ id, address: wallet(id + 1), amount: amount(id + 1) }))} amounts /> },
  { id: "airdrop-wallet-rows-pages", title: "1,240 wallets: pages of 50, three to fix", frame: "both",
    render: () => <WalletRowsDemo initial={Array.from({ length: 1_240 }, (_, id) => ({ id, address: id === 70 || id === 900 ? wallet(id + 1).slice(0, -2) : wallet(id + 1), amount: id === 400 ? "" : amount(id + 1) }))} amounts /> },
];
export default examples;
