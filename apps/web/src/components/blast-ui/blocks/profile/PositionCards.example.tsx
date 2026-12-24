import { PositionCards } from "./PositionCards.tsx";
import { SampleDialog } from "./PnlCardButton.example.client.tsx";
import { pnl } from "./example-pnl.ts";
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "position-cards-closed", title: "A closed trade's card, inside its position", frame: "both", render: () => <SampleDialog><PositionCards callsign="kai" pnl={pnl} coins={[]} coinType="0xb::coin::NOVA" /></SampleDialog> },
];

export default examples;
