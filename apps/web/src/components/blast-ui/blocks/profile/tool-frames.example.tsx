import { EmptyState } from "../../EmptyState.tsx";
import type { KitExample } from "../../kit/catalog/example.ts";
import { HistoryFrame, ListFrame, PresalesFrame, VestingFrame } from "./tool-frames.tsx";
import { VisitedSwitchExample } from "./tool-frames.example.client.tsx";
import { PRESALE_COLUMNS } from "./tool-tabs.ts";

const examples: KitExample[] = [
  { id: "history-frame", title: "History before its rows arrive", frame: "both", height: 560, render: () => <HistoryFrame /> },
  { id: "history-visited-frame", title: "History's Visited tab: coins or wallets, one switch", frame: "both", height: 560, render: () => <HistoryFrame list="coins" /> },
  { id: "history-visited-switch", title: "Coins or wallets", frame: "both", render: () => <VisitedSwitchExample /> },
  { id: "presales-frame", title: "Presales before their rows arrive", frame: "both", height: 560, render: () => <PresalesFrame /> },
  { id: "vesting-frame", title: "Vesting before its rows arrive", frame: "both", height: 560, render: () => <VestingFrame /> },
  { id: "vesting-frame-signed-out", title: "Vesting with no wallet to read", frame: "both", height: 560, render: () => <VestingFrame empty={<EmptyState title="Sign in to see your vestings" />} /> },
  { id: "list-frame-empty", title: "One list with nothing in it", frame: "both", height: 480, render: () => <ListFrame columns={PRESALE_COLUMNS.created} empty={<EmptyState title="No created presales yet" />} label="Created presales" /> },
];

export default examples;
