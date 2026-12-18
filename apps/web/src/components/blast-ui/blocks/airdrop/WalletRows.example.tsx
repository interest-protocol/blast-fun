import type { KitExample } from "../../kit/catalog/example.ts";
import { WalletRowsDemo } from "./WalletRows.example.client.tsx";

const A = "0x7d2c9b0f4e1a6d3c8b5f2e9a0c7d4b1e8f5a2c9d6b3e0f7a4c1d8b5e2f9a6c3d";
const B = "0x1f8e3a6c9d2b5e8f1a4c7d0b3e6f9a2c5d8b1e4f7a0c3d6b9e2f5a8c1d4b7e0f";
const wallet = (id: number) => `0x${(id * 2_654_435_761).toString(16).padStart(64, "a").slice(-64)}`;
/** Realistic amounts: a few large holders, a long tail of small ones. */
const amount = (id: number) => (id % 17 === 0 ? "25000" : id % 5 === 0 ? "1250.5" : String(((id * 37) % 400) + 10));

const examples: KitExample[] = [
  { id: "airdrop-wallet-rows-empty", title: "One empty row to paste into", frame: "both",
    render: () => <WalletRowsDemo initial={[{ id: 0, address: "", amount: "" }]} amounts={false} /> },
  { id: "airdrop-wallet-rows-same", title: "Same amount: a repeat and a row to fix", frame: "both",
    render: () => <WalletRowsDemo initial={[{ id: 0, address: A, amount: "" }, { id: 1, address: B, amount: "" }, { id: 2, address: A, amount: "" }, { id: 3, address: "kai.sui", amount: "" }]} amounts={false} /> },
  { id: "airdrop-wallet-rows-amounts", title: "Amount per wallet: a long symbol and a missing amount", frame: "both",
    render: () => <WalletRowsDemo initial={[{ id: 0, address: A, amount: "1250.5" }, { id: 1, address: B, amount: "" }]} amounts unit="SUIPUMPMAXI" /> },
  { id: "airdrop-wallet-rows-undo", title: "A removed wallet with Undo", frame: "both",
    render: () => <WalletRowsDemo initial={[{ id: 0, address: A, amount: "" }]} amounts={false} undo="Wallet removed" /> },
  { id: "airdrop-wallet-rows-largest", title: "Amount per wallet, 12 rows: search and Largest first", frame: "both",
    render: () => <WalletRowsDemo initial={Array.from({ length: 12 }, (_, id) => ({ id, address: wallet(id + 1), amount: amount(id + 1) }))} amounts /> },
  { id: "airdrop-wallet-rows-pages", title: "1,240 wallets: pages of 50, three to fix", frame: "both",
    render: () => <WalletRowsDemo initial={Array.from({ length: 1_240 }, (_, id) => ({ id, address: id === 70 || id === 900 ? "0x12" : wallet(id + 1), amount: id === 400 ? "" : amount(id + 1) }))} amounts /> },
];
export default examples;
