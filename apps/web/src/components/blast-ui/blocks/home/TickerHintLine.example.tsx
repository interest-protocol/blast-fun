import type { KitExample } from "../../kit/catalog/example.ts";
import { EXAMPLE_HINTS, WORST_HINT } from "./example-ticker-hints.ts";
import { TickerHintLine } from "./TickerHintLine.tsx";
import styles from "./TickerHintLine.example.module.css";

/** Each line in the pill box it is drawn in (`tk`), one per kind. */
function Lines({ place }: Readonly<{ place: "phone" | "desktop" }>) {
  return (
    <div className={styles.lines}>
      {[...EXAMPLE_HINTS, WORST_HINT].map((hint) => (
        <span className="tk" key={hint.id}><TickerHintLine hint={hint} place={place} roll={null} /></span>
      ))}
    </div>
  );
}

const examples: KitExample[] = [
  { id: "ticker-hint-lines-phone", title: "Ticker market events, every kind (phone)", frame: "phone", height: 8 * 52, render: () => <Lines place="phone" /> },
  { id: "ticker-hint-lines-desktop", title: "Ticker market events, every kind (desktop)", frame: "desktop", height: 8 * 52, render: () => <Lines place="desktop" /> },
];

export default examples;
