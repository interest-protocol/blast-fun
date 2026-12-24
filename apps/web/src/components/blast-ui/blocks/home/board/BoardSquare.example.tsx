import type { KitExample } from "../../../kit/catalog/example.ts";
import { KitDefs } from "../../../kit/icons-coin.tsx";
import { BoardSquareTrades, ExampleSquare } from "./BoardSquare.example.client.tsx";
import styles from "./example-board.module.css";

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
        {["PICO", "STONE", "RCLUB", "FRESH"].map((at) => <div className={styles.big} key={at}><ExampleSquare at={at} h={160} w={160} /></div>)}
        <div className={styles.wide}><ExampleSquare at="LOOM" h={96} w={208} /></div>
        {["HALO", "QUILL", "DORMANT"].map((at) => <div className={styles.least} key={at}><ExampleSquare at={at} h={72} w={72} /></div>)}
      </div>
    ),
  },
  {
    // Yours: in its own colors, with what you hold and how it did.
    id: "board-square-held",
    title: "Board square, coins you hold",
    frame: "both",
    height: 720,
    render: () => (
      <div className={styles.row}>
        <KitDefs />
        {["SNOW", "AUG", "SUPERLONGTICKER"].map((at) => <div className={styles.big} key={at}><ExampleSquare at={at} h={160} w={160} /></div>)}
        <div className={styles.wide}><ExampleSquare at="AUG" h={96} w={208} /></div>
        {["SNOW", "SUPERLONGTICKER"].map((at) => <div className={styles.least} key={at}><ExampleSquare at={at} h={72} w={72} /></div>)}
      </div>
    ),
  },
  {
    // What a square shows while you trade on it.
    id: "board-square-trades",
    title: "Board square, while you trade",
    frame: "both",
    height: 1100,
    render: () => <><KitDefs /><BoardSquareTrades /></>,
  },
];

export default examples;
