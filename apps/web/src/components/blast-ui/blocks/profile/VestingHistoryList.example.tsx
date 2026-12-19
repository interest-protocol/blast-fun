import type { KitExample } from "../../kit/catalog/example.ts";
import { VestingHistoryExample } from "./VestingHistoryList.example.client.tsx";

const examples: KitExample[] = [
  { id: "vesting-history-events", title: "Claims and schedule changes, newest first", frame: "both", height: 640,
    render: () => <VestingHistoryExample shape="events" /> },
  { id: "vesting-history-hidden", title: "Hidden balances: figures masked, words kept", frame: "both", height: 600,
    render: () => <VestingHistoryExample shape="hidden" /> },
  { id: "vesting-history-more-failed", title: "The next page failed", frame: "both", height: 640,
    render: () => <VestingHistoryExample shape="moreFailed" /> },
  { id: "vesting-history-empty", title: "No events for this wallet", frame: "both", height: 260,
    render: () => <VestingHistoryExample shape="empty" /> },
  { id: "vesting-history-failed", title: "History unavailable", frame: "both", height: 300,
    render: () => <VestingHistoryExample shape="failed" /> },
  { id: "vesting-history-loading", title: "Loading: rows in the real row's shape", frame: "both", height: 420,
    render: () => <VestingHistoryExample shape="loading" /> },
];
export default examples;
