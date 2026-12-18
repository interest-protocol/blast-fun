import { CallsList, ClaimRowsSkeleton, CreatedPresalesList, PresaleMark, StatusChip } from "./PresaleRows.tsx";
import { presale } from "./example-presale.ts";

const call = {
  presale, committed_usd: "12.00", committed_atoms: "12000000", entry_price_usd: null, price_usd: null, multiple: null,
  value_usd: null, pnl_usd: null, last_commit_ms: 1789458400000, why: "Watching this launch", series: null,
};
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "presale-mark-status", title: "Presale icon and status", frame: "both", render: () => <><PresaleMark presale={presale} /><StatusChip status={presale.status} /></> },
  { id: "presales-backed", title: "Backed presale", frame: "both", render: () => <CallsList calls={{ status: "ready", value: { calls: [call] } }} hidden={false} /> },
  { id: "presales-hidden", title: "Amounts hidden", frame: "both", render: () => <CallsList calls={{ status: "ready", value: { calls: [call] } }} hidden /> },
  { id: "presales-created", title: "Created presale", frame: "both", render: () => <CreatedPresalesList presales={{ status: "ready", value: [presale] }} /> },
  { id: "presales-no-calls", title: "No public activity", frame: "both", render: () => <CallsList calls={{ status: "ready", value: { calls: [] } }} hidden={false} /> },
  { id: "presales-no-created", title: "No created presales", frame: "both", render: () => <CreatedPresalesList presales={{ status: "ready", value: [] }} /> },
  { id: "presales-reads-error", title: "Presale reads error", frame: "both", height: 670, render: () => <><CallsList calls={{ status: "error" }} hidden={false} /><CreatedPresalesList presales={{ status: "error" }} /></> },
  { id: "presales-reads-loading", title: "Presale reads loading", frame: "both", height: 670, render: () => <><CallsList calls={{ status: "loading" }} hidden={false} /><CreatedPresalesList presales={{ status: "loading" }} /></> },
  { id: "presale-claims-loading", title: "Presale claims loading", frame: "both", render: () => <ClaimRowsSkeleton /> },
];

export default examples;
