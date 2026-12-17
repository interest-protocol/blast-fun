import type { KitExample } from "./catalog/example.ts";
import { CopyName } from "./CopyName.tsx";
import styles from "./CopyName.example.module.css";

const examples: KitExample[] = [
  {
    id: "copy-name",
    title: "A wallet as a name, beside a plain name",
    frame: "both",
    height: 80,
    render: () => (
      <p className={styles.row}>
        <span>Quasar</span>
        <CopyName name="0x9f2c…e147" value={`0x9f2c${"0".repeat(56)}e147`} />
      </p>
    ),
  },
];

export default examples;
