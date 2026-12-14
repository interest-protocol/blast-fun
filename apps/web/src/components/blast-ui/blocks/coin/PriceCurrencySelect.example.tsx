import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { CurrencyExample } from "./PriceCurrencySelect.example.client.tsx";

const examples: KitExample[] = [
  { id: "coin-currency", title: "Price in USD or SUI", frame: "both", render: () => <CurrencyExample /> },
  { id: "coin-no-rate", title: "USD unavailable", frame: "both", render: () => <CurrencyExample available={false} /> },
];

export default examples;
