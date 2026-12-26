import type { KitExample } from "../../kit/catalog/example.ts";
import { ClientOnly } from "#web/components/ui-libraries/use-hydrated.tsx";
import { CardActions } from "./CardActions.tsx";

const target = { symbol: "FROGGY", url: "https://blast.fun/c/froggy" };

/** In the browser only, as in its window: which buttons show depends on what the browser can do. */
const examples: KitExample[] = [
  { id: "card-actions-drawing", title: "While the picture is drawn", frame: "both", render: () => <ClientOnly fallback={null}><CardActions made={null} target={target} name="froggy.png" /></ClientOnly> },
  { id: "card-actions-failed", title: "The picture could not be drawn: the link still copies", frame: "both",
    render: () => <ClientOnly fallback={null}><CardActions made={{ key: "", file: null, url: null }} target={target} name="froggy.png" /></ClientOnly> },
];
export default examples;
