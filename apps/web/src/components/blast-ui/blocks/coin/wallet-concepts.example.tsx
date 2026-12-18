import type { KitExample } from "../../kit/catalog/example.ts";
import styles from "./wallet-concepts.module.css";
import { SignalGlyph, WalletConceptIcon, type SignalName, type WalletConcept } from "./wallet-concepts.tsx";

const CONCEPTS: readonly [WalletConcept, string][] = [["deployer", "Dev"], ["whale", "Whale"], ["sniper", "Sniper"], ["smart-money", "Smart Money"], ["vested", "Vested"]];

function Sides({ name }: Readonly<{ name: SignalName }>) {
  return <><SignalGlyph name={name} side="buy" /><SignalGlyph name={name} side="sell" /><SignalGlyph name={name} side="both" /></>;
}

const examples: KitExample[] = [
  { id: "coin-wallet-concepts", title: "Wallet concepts: one icon each, in tags and rows", frame: "both", render: () => <>
    {CONCEPTS.map(([concept, name]) => <span key={concept}><WalletConceptIcon concept={concept} /> {name}</span>)}
  </> },
  { id: "coin-wallet-concepts-named", title: "Smart Money with its name, where a layout has room", frame: "both", render: () => <span className={styles.showNames}>
    <WalletConceptIcon concept="smart-money" name="Smart Money" />
  </span> },
  { id: "coin-signals-dev", title: "Dev buy, sell and both", frame: "both", render: () => <Sides name="Dev" /> },
  { id: "coin-signals-smart", title: "Smart Money buy, sell and both", frame: "both", render: () => <Sides name="Smart Money" /> },
  { id: "coin-signals-large", title: "Whale buy, sell and both", frame: "both", render: () => <Sides name="Whale" /> },
  { id: "coin-signals-top", title: "Smart Money buys and sells on a Whale candle", frame: "both", render: () => <SignalGlyph name="Smart Money" side="both" others={["Whale"]} /> },
  { id: "coin-signals-groups", title: "A candle with several groups", frame: "both", render: () => <SignalGlyph name="Smart Money" side="buy" others={["Whale", "Dev"]} /> },
];
export default examples;
