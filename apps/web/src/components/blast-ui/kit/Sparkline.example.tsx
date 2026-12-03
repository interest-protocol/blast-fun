import type { KitExample } from "./catalog/example.ts";
import { AUG_LINE, DesktopRclubRow, PhoneAugRow, RCLUB_LINE } from "./board-rows.fixture.tsx";
import { KitDefs } from "./icons-coin.tsx";
import styles from "./Sparkline.example.module.css";
import { Sparkline } from "./Sparkline.tsx";

const examples: KitExample[] = [
  {
    // The phone Graduated lane's first row: August's last two hours after its ticker.
    id: "spark-row-phone",
    title: "Phone list row, after the ticker (up)",
    frame: "phone",
    height: 96,
    render: () => (
      <>
        <KitDefs />
        <PhoneAugRow />
      </>
    ),
  },
  {
    // The desktop Graduated lane's RCLUB row: a day's line before the figures.
    id: "spark-row-desktop",
    title: "Desktop list row (down)",
    frame: "desktop",
    height: 96,
    render: () => (
      <>
        <KitDefs />
        <DesktopRclubRow />
      </>
    ),
  },
  {
    id: "spark-forms",
    title: "Every form; a flat line; two points",
    frame: "both",
    height: 220,
    render: () => (
      <div className={styles.row}>
        <KitDefs />
        <Sparkline form="sub" values={AUG_LINE} />
        <Sparkline form="row" values={RCLUB_LINE} />
        <Sparkline form="table" values={AUG_LINE} />
        <Sparkline form="table-s" values={RCLUB_LINE} />
        <Sparkline form="posts" values={AUG_LINE} />
        <Sparkline form="row" values={[1, 1, 1]} />
        <Sparkline form="row" values={[2, 1]} />
        <span className={styles.pic}><Sparkline form="card" values={RCLUB_LINE} /></span>
        <span className={`lg-img ${styles.pic}`}><Sparkline form="image" values={AUG_LINE} /></span>
      </div>
    ),
  },
];

export default examples;
