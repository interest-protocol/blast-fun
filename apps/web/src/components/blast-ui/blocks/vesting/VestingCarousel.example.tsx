import { VestingCarousel, VestingCarouselPending } from "./VestingCarousel.tsx";
import { now, row } from "./example-data.ts";
import type { KitExample } from "../../kit/catalog/example.ts";

const coins = ["NOVA", "SUI", "BLAST", "QSUI", "TSUI", "BLU", "STARS"].map((symbol, index) => ({
  ...row, coin_type: "0x2::coin::" + symbol, coin_symbol: symbol, coin_icon_url: index ? null : row.coin_icon_url,
  schedule_id: "0x" + String(index + 1).repeat(64), released: "0",
  terms: index % 2 ? { kind: "checkpoints" as const, checkpoints: [{ timestamp_ms: String(now + 600000n), cumulative_amount: row.total }] } : row.terms,
}));
const examples: KitExample[] = [
  { id: "vesting-coins-loading", title: "Loading locked coins", frame: "both", render: () => <VestingCarouselPending /> },
  { id: "vesting-coins", title: "Locked by coin", frame: "both", render: () => <VestingCarousel rows={coins} now={now} more={false} /> },
  { id: "vesting-coins-partial", title: "Loaded amounts only", frame: "both", render: () => <VestingCarousel rows={coins} now={now} more /> },
  { id: "vesting-one-coin", title: "One lock", frame: "both", render: () => <VestingCarousel rows={[row]} now={now} more={false} /> },
];
export default examples;
