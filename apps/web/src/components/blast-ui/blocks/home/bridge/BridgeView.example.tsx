import type { KitExample } from "../../../kit/catalog/example.ts";
import { BridgeDemoExample, type BridgeDemo } from "./example-bridge.tsx";

const metamask = { name: "MetaMask", family: "evm", net: "base" } as const;
const ready: Partial<BridgeDemo> = { wallet: metamask, amount: "100" };
const moving = { left: 12, done: false } as const;
const arrived = { left: 0, done: true } as const;

const examples: KitExample[] = [
  { id: "bridge-form", title: "Wallet, Bridge: no wallet yet", frame: "desktop", height: 900, render: () => <BridgeDemoExample frame="desktop" start={{}} /> },
  { id: "bridge-wallets", title: "Wallet, Bridge: Base wallets", frame: "desktop", height: 900, render: () => <BridgeDemoExample frame="desktop" start={{ wallets: true }} /> },
  { id: "bridge-wallets-busy", title: "Wallet, Bridge: approving in MetaMask", frame: "desktop", height: 900, render: () => <BridgeDemoExample frame="desktop" start={{ wallets: true, approving: "MetaMask" }} /> },
  { id: "bridge-empty", title: "Wallet, Bridge: wallet on, nothing typed", frame: "desktop", height: 900, render: () => <BridgeDemoExample frame="desktop" start={{ wallet: metamask }} /> },
  { id: "bridge-quoting", title: "Wallet, Bridge: getting the rate", frame: "desktop", height: 900, render: () => <BridgeDemoExample frame="desktop" start={{ ...ready, quoting: true }} /> },
  { id: "bridge-ready", title: "Wallet, Bridge: 100 USDC from Base, quoted", frame: "desktop", height: 900, render: () => <BridgeDemoExample frame="desktop" start={ready} /> },
  { id: "bridge-details", title: "Wallet, Bridge: quote details open", frame: "desktop", height: 900, render: () => <BridgeDemoExample frame="desktop" start={{ ...ready, details: true }} /> },
  { id: "bridge-short", title: "Wallet, Bridge: more than you hold", frame: "desktop", height: 900, render: () => <BridgeDemoExample frame="desktop" start={{ wallet: metamask, amount: "1000" }} /> },
  { id: "bridge-small", title: "Wallet, Bridge: under Mayan's minimum", frame: "desktop", height: 900, render: () => <BridgeDemoExample frame="desktop" start={{ wallet: metamask, amount: "0.5" }} /> },
  { id: "bridge-switch", title: "Wallet, Bridge: wallet on Base, Ethereum picked", frame: "desktop", height: 900, render: () => <BridgeDemoExample frame="desktop" start={{ ...ready, chain: "ethereum" }} /> },
  { id: "bridge-repriced", title: "Wallet, Bridge: rate moved", frame: "desktop", height: 900, render: () => <BridgeDemoExample frame="desktop" start={{ ...ready, repriced: true }} /> },
  { id: "bridge-signing", title: "Wallet, Bridge: confirm in the wallet, with Cancel", frame: "desktop", height: 900, render: () => <BridgeDemoExample frame="desktop" start={{ ...ready, stage: "sign" }} /> },
  { id: "bridge-cancelled", title: "Wallet, Bridge: cancelled in the wallet", frame: "desktop", height: 900, render: () => <BridgeDemoExample frame="desktop" start={{ ...ready, msg: "You cancelled in MetaMask. Nothing was sent." }} /> },
  { id: "bridge-pick", title: "Wallet, Bridge: coins on Base", frame: "desktop", height: 900, render: () => <BridgeDemoExample frame="desktop" start={{ wallet: metamask, pick: "ext" }} /> },
  { id: "bridge-pick-more", title: "Wallet, Bridge: every chain", frame: "desktop", height: 900, render: () => <BridgeDemoExample frame="desktop" start={{ wallet: metamask, pick: "ext", allChains: true }} /> },
  { id: "bridge-pick-none", title: "Wallet, Bridge: no coin matches", frame: "desktop", height: 900, render: () => <BridgeDemoExample frame="desktop" start={{ wallet: metamask, pick: "ext", query: "zzz" }} /> },
  { id: "bridge-pick-sui", title: "Wallet, Bridge: coins to get on Sui", frame: "desktop", height: 900, render: () => <BridgeDemoExample frame="desktop" start={{ pick: "sui" }} /> },
  { id: "bridge-recent", title: "Wallet, Bridge: on the way in Recent", frame: "desktop", height: 900, render: () => <BridgeDemoExample frame="desktop" start={ready} job={moving} /> },
  { id: "bridge-moving", title: "Wallet, Bridge: on the way", frame: "desktop", height: 900, render: () => <BridgeDemoExample frame="desktop" start={{ ...ready, show: true }} job={moving} /> },
  { id: "bridge-done", title: "Wallet, Bridge: arrived", frame: "desktop", height: 900, render: () => <BridgeDemoExample frame="desktop" start={{ ...ready, show: true }} job={arrived} /> },
  { id: "bridge-out", title: "Wallet, Bridge: 50 SUI out to Base", frame: "desktop", height: 900, render: () => <BridgeDemoExample frame="desktop" start={{ dir: "out", wallet: metamask, amount: "50" }} /> },
  { id: "bridge-out-pick", title: "Wallet, Bridge: coins to get on Base", frame: "desktop", height: 900, render: () => <BridgeDemoExample frame="desktop" start={{ dir: "out", wallet: metamask, pick: "ext" }} /> },
  { id: "bridge-phone-form", title: "Phone wallet, Bridge: no wallet yet", frame: "phone", height: 844, render: () => <BridgeDemoExample frame="phone" start={{}} /> },
  { id: "bridge-phone-ready", title: "Phone wallet, Bridge: 100 USDC from Base, quoted", frame: "phone", height: 844, render: () => <BridgeDemoExample frame="phone" start={ready} /> },
  { id: "bridge-phone-signing", title: "Phone wallet, Bridge: confirm in the wallet, with Cancel", frame: "phone", height: 844, render: () => <BridgeDemoExample frame="phone" start={{ ...ready, stage: "sign" }} /> },
  { id: "bridge-phone-pick", title: "Phone wallet, Bridge: coins on Base", frame: "phone", height: 844, render: () => <BridgeDemoExample frame="phone" start={{ wallet: metamask, pick: "ext" }} /> },
  { id: "bridge-phone-moving", title: "Phone wallet, Bridge: on the way", frame: "phone", height: 844, render: () => <BridgeDemoExample frame="phone" start={{ ...ready, show: true }} job={moving} /> },
  { id: "bridge-phone-done", title: "Phone wallet, Bridge: arrived", frame: "phone", height: 844, render: () => <BridgeDemoExample frame="phone" start={{ ...ready, show: true }} job={arrived} /> },
];

export default examples;
