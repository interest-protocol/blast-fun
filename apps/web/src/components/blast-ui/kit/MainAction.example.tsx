import type { KitExample } from "./catalog/example.ts";
import { ExampleAction } from "./MainAction.example.client.tsx";

const examples: KitExample[] = [
  { id: "mainaction-ready", title: "Ready", frame: "both", height: 96, render: () => <ExampleAction verb="Buy PIP" /> },
  { id: "mainaction-fill", title: "Something is missing: a press goes to the field", frame: "both", height: 96, render: () => <ExampleAction block={{ reason: "Enter an amount" }} verb="Buy PIP" /> },
  { id: "mainaction-wrong", title: "What was entered cannot go through", frame: "both", height: 96, render: () => <ExampleAction block={{ reason: "Not enough SUI", tone: "wrong" }} verb="Buy PIP" /> },
  { id: "mainaction-locked", title: "Only time opens it", frame: "both", height: 96, render: () => <ExampleAction block={{ reason: "Opens in 2h 40m", said: "Not open yet", tone: "locked" }} verb="Buy PIP" /> },
  { id: "mainaction-fix", title: "A press solves it", frame: "both", height: 96, render: () => <ExampleAction block={{ reason: "Use $5 minimum", tone: "wrong", fixes: true }} verb="Place order" /> },
  { id: "mainaction-long", title: "A long reason takes a second line", frame: "both", height: 112, render: () => <ExampleAction block={{ reason: "Set a market cap below $13.7K, or the order fills right away", tone: "wrong" }} verb="Place order" /> },
  { id: "mainaction-waiting", title: "Waiting for a balance", frame: "both", height: 96, render: () => <ExampleAction verb="Buy PIP" waiting /> },
  { id: "mainaction-working", title: "Working", frame: "both", height: 96, render: () => <ExampleAction verb="Place order" working="Placing order…" /> },
  { id: "mainaction-done", title: "Done", frame: "both", height: 96, render: () => <ExampleAction done="Bought" verb="Buy PIP" /> },
];

export default examples;
