import { CREATE_SUI_QUOTE_TYPE, CREATE_QUOTE_TYPE } from "@blast/core/web/contracts/create.ts";
import type { KitExample } from "../../kit/catalog/example.ts";
import { LaunchPair } from "./LaunchPair.tsx";

const examples: KitExample[] = [
  { id: "launch-pair", title: "Trading pair", frame: "both", render: () => <LaunchPair symbol="SUI" coinType={CREATE_SUI_QUOTE_TYPE} open={false} /> },
  { id: "launch-pair-open", title: "Pair picker open", frame: "both", render: () => <LaunchPair symbol="SUI" coinType={CREATE_SUI_QUOTE_TYPE} open /> },
  { id: "launch-pair-usdc", title: "USDC selected", frame: "both", render: () => <LaunchPair symbol="USDC" coinType={CREATE_QUOTE_TYPE} open={false} /> },
  { id: "launch-pair-locked", title: "Only one pair available", frame: "both", render: () => <LaunchPair disabled symbol="SUI" coinType={CREATE_SUI_QUOTE_TYPE} open={false} /> },
];

export default examples;
