import type { KitExample } from "../../kit/catalog/example.ts";
import { Unit } from "../../../social/launch/LaunchUnit.tsx";
import { LaunchBalance } from "./LaunchBalance.tsx";

function balance(atoms: bigint, symbol = "SUI", decimals = 9, defaultOpen = false) {
  return <LaunchBalance atoms={atoms} decimals={decimals} symbol={symbol} defaultOpen={defaultOpen}><Unit symbol={symbol} /></LaunchBalance>;
}

const examples: KitExample[] = [
  { id: "launch-balance", title: "First buy balance", frame: "both", render: () => balance(140_100_000_000n) },
  { id: "launch-balance-zero", title: "Zero balance", frame: "both", render: () => balance(0n) },
  { id: "launch-balance-tiny", title: "One MIST", frame: "both", render: () => balance(1n) },
  { id: "launch-balance-large", title: "Large SUI balance", frame: "both", render: () => balance(1_234_567_891_234_567n) },
  { id: "launch-balance-usdc", title: "Large USDC balance", frame: "both", render: () => balance(2n ** 64n - 1n, "USDC", 6) },
  { id: "launch-balance-blub", title: "Large BLUB balance", frame: "both", render: () => balance(2n ** 64n - 1n, "BLUB", 2) },
  { id: "launch-balance-exact", title: "Exact balance open", frame: "both", render: () => balance(1_234_567_891_234_567n, "SUI", 9, true) },
];

export default examples;
