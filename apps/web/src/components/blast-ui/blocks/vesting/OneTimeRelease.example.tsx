import type { KitExample } from "../../kit/catalog/example.ts";
import { now, single, unlock } from "./example-data.ts";
import { OneTimeRelease } from "./OneTimeRelease.tsx";

const examples: KitExample[] = [
  { id: "vesting-single-locked", title: "One-time release", frame: "both", render: () => <OneTimeRelease schedule={single} now={now} unlock={unlock} symbol="NOVA" /> },
  { id: "vesting-single-ready", title: "Unlocked", frame: "both", render: () => <OneTimeRelease schedule={single} now={unlock} unlock={unlock} symbol="NOVA" /> },
  { id: "vesting-single-claimed", title: "Fully claimed", frame: "both", render: () => <OneTimeRelease schedule={{...single, released: single.total}} now={unlock} unlock={unlock} symbol="NOVA" /> },
  { id: "vesting-single-hidden", title: "Your own, with amounts hidden", frame: "both", render: () => <OneTimeRelease schedule={single} now={now} unlock={unlock} symbol="NOVA" hidden /> },
];
export default examples;
