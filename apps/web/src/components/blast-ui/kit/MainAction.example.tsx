import type { KitExample } from "./catalog/example.ts";
import { MainActionExample } from "./MainAction.example.client.tsx";

const examples: KitExample[] = [
  { id: "mainaction-ready", title: "Ready", frame: "both", height: 96, render: () => <MainActionExample verb="Buy PIP" /> },
  { id: "mainaction-fill", title: "Something is missing: a press goes to the field", frame: "both", height: 96, render: () => <MainActionExample reason="Enter an amount" verb="Buy PIP" /> },
  { id: "mainaction-wrong", title: "What was entered cannot go through", frame: "both", height: 96, render: () => <MainActionExample reason="Not enough SUI" tone="wrong" verb="Buy PIP" /> },
  { id: "mainaction-fix", title: "A press solves it", frame: "both", height: 96, render: () => <MainActionExample reason="Use $5 minimum" tone="wrong" press="fix" verb="Place order" /> },
  { id: "mainaction-long", title: "A long reason takes a second line", frame: "both", height: 112, render: () => <MainActionExample reason="Set a market cap below $13.7K, or the order fills right away" tone="wrong" verb="Place order" /> },
  { id: "mainaction-waiting", title: "Waiting for a balance", frame: "both", height: 96, render: () => <MainActionExample verb="Buy PIP" waiting /> },
  { id: "mainaction-working", title: "Working", frame: "both", height: 96, render: () => <MainActionExample verb="Place order" working="Placing order…" /> },
  { id: "mainaction-done", title: "Done", frame: "both", height: 96, render: () => <MainActionExample done="Bought" verb="Buy PIP" /> },
];

export default examples;
