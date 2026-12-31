import type { KitExample } from "./catalog/example.ts";
import { ResizeEdge } from "./ResizeEdge.tsx";
import styles from "./ResizeEdge.example.module.css";

const limits = { min: 8, max: 20, start: 12 };
const still = () => {};

const examples: KitExample[] = [
  {
    id: "resize-edge",
    title: "Edges that drag to resize a panel",
    frame: "desktop",
    height: 140,
    render: () => <div className={styles.panel}>
      <ResizeEdge label="Resize the width" edge="start" size={null} limits={limits} panel={() => null} onDrag={still} onSize={still} />
      <ResizeEdge label="Resize the height" edge="bottom" size={null} limits={limits} panel={() => null} onDrag={still} onSize={still} />
    </div>,
  },
];

export default examples;
