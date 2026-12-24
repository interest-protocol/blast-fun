import type { KitExample } from "./catalog/example.ts";
import { Spinner, SpinnerRow } from "./Spinner.tsx";
import styles from "./Spinner.example.module.css";

const examples: KitExample[] = [
  { id: "spinner-default", title: "Ring", frame: "both", height: 120, render: () => <Spinner /> },
  { id: "spinner-thin", title: "Ring inside a button (thin)", frame: "both", height: 120, render: () => <Spinner weight="thin" /> },
  {
    // The phone board's Launches card, ending in the row while the next page loads.
    id: "spinner-row",
    title: "Loading more, phone lane card",
    frame: "phone",
    height: 120,
    render: () => (
      <div className={styles.lane}>
        <div className="k-card m list">
          <SpinnerRow label="Loading more" />
        </div>
      </div>
    ),
  },
  {
    // The desktop board's Posts feed column.
    id: "spinner-row-feed",
    title: "Loading more posts, desktop feed",
    frame: "desktop",
    height: 120,
    render: () => (
      <div className="hp-wrap">
        <div className="hp-feed">
          <SpinnerRow label="Loading more posts" />
        </div>
      </div>
    ),
  },
];

export default examples;
