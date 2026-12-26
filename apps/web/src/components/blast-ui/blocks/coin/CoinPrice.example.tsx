import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { KitExample } from "../../kit/catalog/example.ts";
import { CoinPrice, type CoinPriceValue } from "./CoinPrice.tsx";

const SUI = { id: SUI_COIN_TYPE, symbol: "SUI", coinType: SUI_COIN_TYPE };

/** The two prices the purchase examples share. */
export const SUI_PRICE: CoinPriceValue = { amount: "25", unit: SUI };
export const NAME_PRICE: CoinPriceValue = { amount: "50", unit: SUI };

const examples: KitExample[] = [
  { id: "coin-price", title: "In a sentence", frame: "both", render: () => <p><CoinPrice price={SUI_PRICE} /> for 24 hours, or <CoinPrice price={NAME_PRICE} /> for one year.</p> },
];

export default examples;
