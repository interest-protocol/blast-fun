import { VestingPanel, AllocationBar } from "./CoinVesting.tsx";
import { LockedCurve } from "./LockedCurve.tsx";
import { coinRows, rows, now } from "./example-data.ts";
import type { KitExample } from "../../kit/catalog/example.ts";

const NOVA = { symbol: "NOVA", priceUsd: "0.42", marketCapUsd: "4200000" };
const UNPRICED = { symbol: "NOVA", priceUsd: null, marketCapUsd: null };

const examples: KitExample[] = [
  { id: "vesting-empty-panel", title: "No vestings", frame: "both", render: () => <VestingPanel coin={{ ...UNPRICED, symbol: "SUI" }} vestCoin={{ coinType: "0x2::sui::SUI", symbol: "SUI" }} rows={[]} now={now} partial={false} wallet={null} /> },
  { id: "vesting-allocation-bar", title: "Paid, ready and locked", frame: "both", render: () => <AllocationBar paid={15n} ready={30n} locked={55n} /> },
  { id: "vesting-coin-tape", title: "A coin's vestings", frame: "both", render: () => <VestingPanel rows={coinRows} now={now} partial={false} coin={NOVA} wallet={coinRows[0]!.beneficiary} /> },
  { id: "vesting-coin-unpriced", title: "Before the price is known", frame: "both", render: () => <VestingPanel rows={coinRows} now={now} partial={false} coin={UNPRICED} wallet={null} /> },
  { id: "vesting-coin-partial", title: "More to load", frame: "both", render: () => <VestingPanel rows={rows} now={now} partial coin={NOVA} wallet={null} /> },
  { id: "vesting-locked-curve", title: "What stays locked", frame: "both", render: () => <LockedCurve rows={rows} nowMs={Number(now)} ticks={3} say={coins => coins + " NOVA"} share={() => null} /> },
];
export default examples;
