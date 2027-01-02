import type { KitExample } from "../../../kit/catalog/example.ts";
import { WriteThesisExample } from "./WriteThesis.example.client.tsx";
import styles from "./example-posts.module.css";

const examples: KitExample[] = [
  { id: "write-thesis-desktop", title: "The line a thesis starts from, for a member, a visitor, and one who has to wait", frame: "desktop", height: 260,
    render: () => <div className={styles.card}><WriteThesisExample frame="desktop" /><WriteThesisExample frame="desktop" visitor /><WriteThesisExample frame="desktop" opensAt="14:05" /></div> },
  { id: "write-thesis-phone", title: "The line a thesis starts from (phone)", frame: "phone", height: 260,
    render: () => <><WriteThesisExample frame="phone" /><WriteThesisExample frame="phone" visitor /><WriteThesisExample frame="phone" opensAt="14:05" /></> },
];

export default examples;
