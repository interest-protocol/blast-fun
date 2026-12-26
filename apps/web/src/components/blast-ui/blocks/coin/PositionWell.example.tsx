import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { PositionWell } from "./PositionWell.tsx";
import styles from "./ThesisPost.example.module.css";

const examples: KitExample[] = [
  {
    id: "position-well-compact",
    title: "Compact wells on a thesis: a call, a trade, a commit with no price yet",
    frame: "both",
    render: () => (
      <div className={styles.wells}>
        <PositionWell compact href="#kstl" label="$KSTL, Kestrel"
          position={{ title: "$KSTL", sub: "Kestrel", stats: [{ label: "Now", value: "$0.0021" }, { label: "Since", value: "4.2×", tone: "up" }] }} />
        <PositionWell compact href="#kstl" label="$KSTL, Kestrel"
          position={{ title: "$KSTL", sub: "Kestrel", stats: [{ label: "At", value: "$0.0013" }, { label: "Since", value: "−8.4%", tone: "down" }] }} />
        <PositionWell compact href="#mrdn" label="$MRDN, Meridian" position={{ title: "$MRDN", sub: "Meridian", stats: [] }} />
      </div>
    ),
  },
];

export default examples;
