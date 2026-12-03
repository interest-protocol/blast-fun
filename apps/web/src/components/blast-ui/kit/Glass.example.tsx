import type { KitExample } from "./catalog/example.ts";
import styles from "./Glass.example.module.css";
import { Glass } from "./Glass.tsx";
import { BellIcon } from "./icons.tsx";
import { IconButtonLink } from "./IconButton.tsx";

const examples: KitExample[] = [
  {
    // The phone board's header: the bell in a thin glass dock.
    id: "glass-dock-phone",
    title: "Thin dock, phone header",
    frame: "phone",
    height: 80,
    render: () => (
      <div className={styles.headerEnd}>
        <Glass className={styles.tight} dock="md">
          <IconButtonLink
            aria-label="Notifications"
            hit
            href="/notifications"
            size="sm"
          >
            <BellIcon />
          </IconButtonLink>
        </Glass>
      </div>
    ),
  },
  {
    id: "glass-thick",
    title: "Thick layer",
    frame: "both",
    height: 140,
    render: () => (
      <div className={styles.stage}>
        <Glass className={styles.panel} weight="thick">
          Thick glass
        </Glass>
      </div>
    ),
  },
  {
    id: "glass-thick-solid",
    title: "Thick layer, solid (over busy content)",
    frame: "both",
    height: 140,
    render: () => (
      <div className={styles.stage}>
        <Glass className={styles.panel} solid weight="thick">
          Solid glass
        </Glass>
      </div>
    ),
  },
];

export default examples;
