import type { KitExample } from "../../../kit/catalog/example.ts";
import { KitDefs } from "../../../kit/icons-coin.tsx";
import { BoardSquare } from "./BoardSquare.tsx";
import { EXAMPLE_COINS } from "./example-board.ts";
import styles from "./example-board.module.css";

const coin = (key: string) => EXAMPLE_COINS.get(key)!;

const examples: KitExample[] = [
  {
    // Not yours: dark and gray. Bonding, close to graduating, graduated with its day line, and a coin with no price yet.
    id: "board-square",
    title: "Board square, coins you do not hold",
    frame: "both",
    height: 720,
    render: () => (
      <div className={styles.row}>
        <KitDefs />
        {["PICO", "STONE", "RCLUB", "FRESH"].map((key) => <div className={styles.big} key={key}><BoardSquare coin={coin(key)} h={160} w={160} /></div>)}
        <div className={styles.wide}><BoardSquare coin={coin("LOOM")} h={96} w={208} /></div>
        {["HALO", "QUILL", "DORMANT"].map((key) => <div className={styles.least} key={key}><BoardSquare coin={coin(key)} h={72} w={72} /></div>)}
      </div>
    ),
  },
  {
    // Yours: in its own colors, with what you hold and how it did. The last one has a trade on its way.
    id: "board-square-held",
    title: "Board square, coins you hold",
    frame: "both",
    height: 720,
    render: () => (
      <div className={styles.row}>
        <KitDefs />
        {["SNOW", "AUG", "SUPERLONGTICKER"].map((key) => <div className={styles.big} key={key}><BoardSquare coin={coin(key)} h={160} w={160} /></div>)}
        <div className={styles.wide}><BoardSquare coin={coin("AUG")} h={96} w={208} /></div>
        {["SNOW", "SUPERLONGTICKER"].map((key) => <div className={styles.least} key={key}><BoardSquare coin={coin(key)} h={72} w={72} /></div>)}
        <div className={styles.big}><BoardSquare busy coin={coin("MOON")} h={160} w={160} /></div>
      </div>
    ),
  },
];

export default examples;
