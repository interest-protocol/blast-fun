import type { KitExample } from "./catalog/example.ts";
import { MainAction } from "./MainAction.tsx";

const act = () => {};

const examples: KitExample[] = [
  { id: "mainaction-ready", title: "Ready", frame: "both", height: 96, render: () => <MainAction onPress={act} verb="Buy PIP" /> },
  { id: "mainaction-fill", title: "Something is missing: a press goes to the field", frame: "both", height: 96, render: () => <MainAction block={{ reason: "Enter an amount", goTo: act }} onPress={act} verb="Buy PIP" /> },
  { id: "mainaction-wrong", title: "What was entered cannot go through", frame: "both", height: 96, render: () => <MainAction block={{ reason: "Not enough SUI", tone: "wrong", goTo: act }} onPress={act} verb="Buy PIP" /> },
  { id: "mainaction-locked", title: "Only time opens it", frame: "both", height: 96, render: () => <MainAction block={{ reason: "Opens in 2h 40m", said: "Not open yet", tone: "locked" }} onPress={act} verb="Buy PIP" /> },
  { id: "mainaction-fix", title: "A press solves it", frame: "both", height: 96, render: () => <MainAction block={{ reason: "Use $5 minimum", tone: "wrong", fix: act }} onPress={act} verb="Place order" /> },
  { id: "mainaction-long", title: "A long reason takes a second line", frame: "both", height: 112, render: () => <MainAction block={{ reason: "Set a market cap below $13.7K, or the order fills right away", tone: "wrong", goTo: act }} onPress={act} verb="Place order" /> },
  { id: "mainaction-waiting", title: "Waiting for a balance", frame: "both", height: 96, render: () => <MainAction onPress={act} verb="Buy PIP" waiting /> },
  { id: "mainaction-working", title: "Working", frame: "both", height: 96, render: () => <MainAction onPress={act} verb="Place order" working="Placing order…" /> },
  { id: "mainaction-done", title: "Done", frame: "both", height: 96, render: () => <MainAction done="Bought" onPress={act} verb="Buy PIP" /> },
];

export default examples;
