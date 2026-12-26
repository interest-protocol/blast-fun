import type { KitExample } from "../../kit/catalog/example.ts";
import { StageIcon } from "./StageIcon.tsx";
import styles from "./StageIcon.example.module.css";

const STAGES = [
  ["new", "New"],
  ["graduating", "Bonding"],
  ["graduated", "Graduated"],
] as const;

/** The three marks large, to judge the motion, then at the lane header's 19 px. */
function StageIconsExample() {
  return (
    <div className={styles.board}>
      <div className={styles.large}>
        {STAGES.map(([stage]) => (
          <span className={styles.mark} data-stage={stage} key={stage}><StageIcon size={96} stage={stage} /></span>
        ))}
      </div>
      <div className={styles.small}>
        {STAGES.map(([stage, title]) => (
          <span className={styles.mark} data-stage={stage} key={stage}><StageIcon stage={stage} />{title}</span>
        ))}
      </div>
    </div>
  );
}

const examples: KitExample[] = [
  { id: "stage-icons", title: "Stage marks looping: bomb (New), flame (Bonding), rocket (Graduated)", frame: "desktop", height: 260, render: () => <StageIconsExample /> },
];

export default examples;
