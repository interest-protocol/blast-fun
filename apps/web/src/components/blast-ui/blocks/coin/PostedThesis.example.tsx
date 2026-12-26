import type { KitExample } from "../../kit/catalog/example.ts";
import { thesisSamples } from "./example-theses.tsx";
import { PostedThesis } from "./PostedThesis.tsx";
import { ThesisList } from "./ThesisPost.tsx";

const list = (home: boolean) => <ThesisList label="Theses">{thesisSamples(home).map((sample) => <li key={sample.thesis.id}><PostedThesis {...sample} /></li>)}</ThesisList>;

const examples: KitExample[] = [
  { id: "posted-thesis-home", title: "Over every coin: a win, a loss, long words, nothing known", frame: "both", render: () => list(true) },
  { id: "posted-thesis-coin", title: "On the coin's own page", frame: "both", render: () => list(false) },
];

export default examples;
