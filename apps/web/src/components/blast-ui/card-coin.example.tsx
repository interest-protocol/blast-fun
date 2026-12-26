import { Logo } from "./card-coin.example.client.tsx";
import { NOVA_COIN } from "./example-coins.ts";
import type { KitExample } from "./kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "card-coin-initial", title: "Coin with no logo", frame: "both", render: () => <Logo coinType={NOVA_COIN} iconUrl={null} /> },
  { id: "card-coin-sui", title: "Brand coin", frame: "both", render: () => <Logo coinType="0x2::sui::SUI" iconUrl={null} /> },
];
export default examples;
