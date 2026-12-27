import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { ExampleBoard } from "./Leaderboard.example.client.tsx";
import { ExamplePlace, ExampleYou } from "./OwnPlace.example.client.tsx";
const examples: KitExample[] = [
  {
    id: "leaderboard-own-place",
    title: "The reader's own place, far down",
    frame: "both",
    render: () => <ExampleBoard state="own" />,
  },
  {
    id: "leaderboard-guest",
    title: "Signed out",
    frame: "both",
    render: () => <ExampleBoard state="guest" />,
  },
  {
    id: "leaderboard-place-states",
    title: "Far down, leading, no trades, signed out",
    frame: "both",
    render: () => (
      <>
        <ExamplePlace state="low" />
        <ExamplePlace state="leader" />
        <ExamplePlace state="idle" />
        <ExamplePlace state="guest" />
        <ExampleYou />
      </>
    ),
  },
];
export default examples;
