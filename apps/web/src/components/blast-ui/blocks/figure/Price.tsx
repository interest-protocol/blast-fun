import styles from "./Price.module.css";

const SUBSCRIPT = /([₀-₉]+)/u;
const DIGIT = (char: string) => String(char.codePointAt(0)! - 0x2080);

/**
 * A unit price as `readableUsdPrice` writes it (`$0.0₄812`), its zero count drawn as a small
 * lowered figure in the page's own font (subscript glyphs are missing from most faces).
 */
export function Price({ text }: Readonly<{ text: string }>) {
  const match = SUBSCRIPT.exec(text);
  const zeros = match?.[1];
  return <span className="num" data-slot="price">
    <span className="sr-only">Price </span>
    {match && zeros ? <>
      {text.slice(0, match.index)}
      <span className={styles.zeros}>{[...zeros].map(DIGIT).join("")}</span>
      {text.slice(match.index + zeros.length)}
    </> : text}
  </span>;
}
