import clsx from "clsx";

import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { KitButton } from "../../kit/KitButton.tsx";
import { FeeAmounts, FeeSummary, FeeSummaryPending } from "./FeeSummary.tsx";
import fade from "../../FadeCard.module.css";
import styles from "./bonding-coin.module.css";

/** The coin page's creator fees card: it holds the claim button, so it keeps one fill. */
const card = clsx(styles.creatorFees, fade.solid);
const units = { symbol: "JOEY", memeDecimals: 6, quoteSymbol: "SUI", quoteDecimals: 9 };
const zero = { accrued: 0n, outstanding: 0n, claimed: 0n };
const curve = { quote: { accrued: 2500000000n, claimed: 2000000000n, outstanding: 500000000n }, meme: zero };
const pool = { quote: zero, meme: { accrued: 123000000n, claimed: 3000000n, outstanding: 120000000n } };

const examples: KitExample[] = [
  { id: "coin-fees-caps", title: "Assigned creator", frame: "both", render: () => <section className={card} data-coin-surface=""><FeeSummary units={units} creator={curve} /><KitButton block size="lg">Claim creator caps</KitButton></section> },
  { id: "coin-fees-curve", title: "Available creator fees", frame: "both", render: () => <section className={card} data-coin-surface=""><FeeSummary units={units} creator={curve} /></section> },
  { id: "coin-fees-pool", title: "Two reward tokens", frame: "both", render: () => <section className={card} data-coin-surface=""><FeeSummary units={units} creator={curve} pool={pool} /></section> },
  { id: "coin-fees-claimed", title: "Fully claimed", frame: "both", render: () => <section className={card} data-coin-surface=""><FeeSummary units={units} creator={{ quote: { ...zero, accrued: 2500000000n, claimed: 2500000000n }, meme: zero }} /></section> },
  { id: "coin-fees-pending", title: "Fees still being read", frame: "both", render: () => <section className={card} data-coin-surface=""><FeeSummaryPending /></section> },
  { id: "coin-fee-amounts", title: "One party's balance in both tokens", frame: "both", render: () => <section className={card} data-coin-surface=""><dl className={styles.feeSummary}><div><dt>To pay out</dt><dd><FeeAmounts units={units} meme={120000000n} quote={500000000n} /></dd></div></dl></section> },
];

export default examples;
