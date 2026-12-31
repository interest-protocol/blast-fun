import { CoinMark } from "../../CoinMark.tsx";
import type { KitExample } from "../../kit/catalog/example.ts";
import { CoveredPictureButton } from "./CoveredPicture.tsx";
import styles from "./bonding-coin.module.css";

const COVERED = "/examples/nova.svg#covered";
const picture = (src: string) => <span className={styles.heroMark}>
  <CoinMark coin={{ key: "nova", iconUrl: src, symbol: "NOVA" }} size={55} /><CoveredPictureButton src={src} />
</span>;

const examples: KitExample[] = [
  { id: "covered-picture", title: "Blurred until asked", frame: "both", render: () => picture(COVERED) },
];
export default examples;
