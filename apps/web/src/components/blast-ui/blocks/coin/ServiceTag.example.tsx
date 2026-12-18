import type { KitExample } from "../../kit/catalog/example.ts";
import { ServiceTag } from "./ServiceTag.tsx";
import type { ServiceKind } from "@blast/core/modules/launchpad-contract/links.ts";

const NAMES: Readonly<Record<ServiceKind, string>> = {
  exchange: "Binance hot wallet", router: "Cetus Aggregator", bridge: "Wormhole", gas_station: "Shinami gas station",
  payout: "Blast rewards", blast: "Blast treasury", service: "Burn address",
};

const examples: KitExample[] = [
  { id: "service-tag", title: "Every service kind, its name on hover", frame: "both", height: 120, render: () => <p>
    {(Object.keys(NAMES) as ServiceKind[]).map((kind) => <span key={kind}><ServiceTag service={{ kind, name: NAMES[kind] }} />{" "}</span>)}
  </p> },
];

export default examples;
