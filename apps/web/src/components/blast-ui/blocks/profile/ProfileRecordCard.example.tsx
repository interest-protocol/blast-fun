import { ProfileRecordCard } from "./ProfileRecordCard.tsx";
import { ExampleRecord } from "./ProfileRecordCard.example.client.tsx";
import { large, pnl } from "./example-pnl.ts";

const visitor = { callsign: "kai", hidden: false };
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "profile-pnl-ranges", title: "Wallet periods and claim", frame: "both", height: 620, render: () => <ExampleRecord /> },
  { id: "profile-pnl-unpriced-coin", title: "A coin without a dollar value", frame: "both", height: 620, render: () => <ExampleRecord unpriced /> },
  { id: "profile-pnl-skips-card", title: "A total that skips a coin keeps its PnL card", frame: "both", height: 620, render: () => <ExampleRecord unpriced lifetime /> },
  { id: "profile-pnl-without-period", title: "Lifetime result only", frame: "both", height: 620, render: () => <ExampleRecord missingPeriod /> },
  { id: "profile-pnl-owner-loading", title: "Your record while it loads", frame: "both", height: 620, render: () => <ExampleRecord loading /> },
  { id: "profile-pnl-public", title: "Public record", frame: "both", height: 500, render: () => <ProfileRecordCard {...visitor} worth="$184.20" pnl={{ status: "ready", value: pnl }} /> },
  { id: "profile-pnl-long", title: "Long figures and names", frame: "both", height: 260, render: () => <ProfileRecordCard {...visitor} worth="$1,212,480.55" pnl={{ status: "ready", value: large }} /> },
  { id: "profile-pnl-wallet", title: "One wallet’s record, on its page", frame: "both", height: 500, render: () => <ProfileRecordCard {...visitor} pnl={{ status: "ready", value: pnl }} /> },
  { id: "profile-pnl-unlinked", title: "A wallet not linked to your account", frame: "both", height: 500, render: () => <ProfileRecordCard hidden={false} onLink={() => {}} pnl={{ status: "ready", value: pnl }} /> },
  { id: "profile-pnl-hidden", title: "Hidden amounts", frame: "both", render: () => <ProfileRecordCard {...visitor} hidden pnl={{ status: "ready", value: pnl }} /> },
  { id: "profile-pnl-pending", title: "Reading the record", frame: "both", render: () => <ProfileRecordCard {...visitor} pnl={{ status: "loading" }} /> },
  { id: "profile-claim-only", title: "Known claim without trading results", frame: "both", render: () => <ProfileRecordCard {...visitor} claimable="32.00" pnl={{ status: "none" }} /> },
  { id: "profile-pnl-error", title: "Record unavailable", frame: "both", render: () => <ProfileRecordCard {...visitor} pnl={{ status: "error" }} /> },
  { id: "profile-pnl-zero", title: "Break even", frame: "both", render: () => <ProfileRecordCard {...visitor} pnl={{ status: "ready", value: { ...pnl, assets: [], totals: { total_usd: "0.00", unrealized_usd: "0.00", realized_usd: "0.00" } } }} /> },
];

export default examples;
