import type { KitExample } from "../../kit/catalog/example.ts";
import { SignalGlyph, type SignalName } from "./SignalGlyph.tsx";

function Sides({ name }: Readonly<{ name: SignalName }>) {
  return <><SignalGlyph name={name} side="buy" /><SignalGlyph name={name} side="sell" /></>;
}

const examples: KitExample[] = [
  { id: "coin-signals-dev", title: "Creator buy and sell", frame: "both", render: () => <Sides name="Developer" /> },
  { id: "coin-signals-smart", title: "Smart Money buy and sell", frame: "both", render: () => <Sides name="Smart Money" /> },
  { id: "coin-signals-top", title: "Top trader buy and sell", frame: "both", render: () => <Sides name="Top Traders" /> },
  { id: "coin-signals-large", title: "Large buy and sell", frame: "both", render: () => <Sides name="Large trades" /> },
];
export default examples;
