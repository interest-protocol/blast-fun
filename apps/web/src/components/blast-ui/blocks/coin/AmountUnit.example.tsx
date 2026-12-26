import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { KitExample } from "../../kit/catalog/example.ts";
import { AmountUnit } from "./AmountUnit.tsx";

const examples: KitExample[] = [
  { id: "amount-unit-brands", title: "Known quotes: SUI and USDC logos", frame: "both", render: () => <p className="num">0.374<AmountUnit unit={{ id: SUI_COIN_TYPE, symbol: "SUI", coinType: SUI_COIN_TYPE }} /> · $17.80<AmountUnit unit={{ id: USDC_COIN_TYPE, symbol: "USDC", coinType: USDC_COIN_TYPE }} /></p> },
  { id: "amount-unit-generated", title: "No logo: the coin's generated mark", frame: "both", render: () => <p className="num">9,850<AmountUnit unit={{ id: "0x2::froggy::FROGGY", symbol: "FROGGY" }} /></p> },
];

export default examples;
