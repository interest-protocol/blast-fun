import { Logo, TYPE } from "./card-coin.example.client.tsx";
import type { KitExample } from "./kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "card-coin-initial", title: "Coin with no logo", frame: "both", render: () => <Logo coinType={TYPE} iconUrl={null} /> },
  { id: "card-coin-sui", title: "Brand coin", frame: "both", render: () => <Logo coinType="0x2::sui::SUI" iconUrl={null} /> },
];
export default examples;
