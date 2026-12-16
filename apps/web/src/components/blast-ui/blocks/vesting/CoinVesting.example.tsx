import { VestingPanel, AllocationBar, CoinVestingSummary, CoinSchedules } from "./CoinVesting.tsx";
import { rows, now } from "./example-data.ts";
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "vesting-empty-panel", title: "No vestings", frame: "both", render: () => <VestingPanel vestCoin={{ coinType: "0x2::sui::SUI", symbol: "SUI" }} rows={[]} now={now} partial={false} wallet={null} /> },
  { id: "vesting-allocation-bar", title: "Paid, ready and locked", frame: "both", render: () => <AllocationBar paid={15n} ready={30n} locked={55n} /> },
  { id: "vesting-coin-vesting", title: "Coin supply", frame: "both", render: () => <CoinVestingSummary rows={rows} now={now} partial={false} /> },
  { id: "vesting-coin-partial", title: "Outstanding across pages", frame: "both", render: () => <CoinVestingSummary rows={rows} now={now} partial aggregate={{made:true,receives:false,remaining:"180000000000"}} /> },
  { id: "vesting-coin-tape", title: "Coin vestings", frame: "both", render: () => <CoinSchedules rows={rows} now={now} partial={false} wallet={rows[0]!.beneficiary} /> },
];
export default examples;
