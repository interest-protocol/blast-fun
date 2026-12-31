import type { KitExample } from "./catalog/example.ts";
import { StillEdge } from "./ResizeEdge.example.client.tsx";
import styles from "./ResizeEdge.example.module.css";

const examples: KitExample[] = [
  {
    id: "resize-edge",
    title: "Edges that drag to resize a panel",
    frame: "desktop",
    height: 140,
    render: () => <div className={styles.panel}>
      <StillEdge label="Resize the width" edge="start" />
      <StillEdge label="Resize the height" edge="bottom" />
    </div>,
  },
];

export default examples;
