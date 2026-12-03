import { readableUsdPrice } from "../../../lib/market-format.ts";

const SUBSCRIPT = "₀₁₂₃₄₅₆₇₈₉";

/**
 * A unit price split for display: `lead` and `tail` around the count of zeros written small
 * (`$0.0` `₅` `94` for $0.0000094), and `plain`, the whole figure spelled out for screen readers.
 * A price without a run of four zeros has only `lead`.
 */
export function priceParts(raw: string): Readonly<{ lead: string; zeros: string; tail: string; plain: string }> {
  const text = readableUsdPrice(raw);
  const match = /^\$0\.0([₀-₉]+)(\d+)$/.exec(text);
  if (!match) return { lead: text, zeros: "", tail: "", plain: text };
  const count = Number([...match[1]!].map((char) => SUBSCRIPT.indexOf(char)).join(""));
  return { lead: "$0.0", zeros: String(count), tail: match[2]!, plain: `$0.${"0".repeat(count)}${match[2]}` };
}

export type PriceProps = Readonly<{
  /** The price in dollars as a decimal string, e.g. "0.0000094". */
  usd: string;
  /**
   * `phone`: the rich row's price, drawn for the eye (`<sub>` zeros) with "Price $0.0000094"
   * spoken; `desktop`: the desktop rich row's `lr2-px`, its zeros in subscript digits.
   */
  form: "phone" | "desktop";
}>;

/**
 * A coin's unit price in a list row, the site's way (`readableUsdPrice`): cents from a dollar,
 * significant digits under it, and four or more leading zeros counted in a small subscript.
 * Its size and colour come from the row line it sits in (`lr-l2`, `lr2-l2`).
 */
export function Price({ usd, form }: PriceProps) {
  const { lead, zeros, tail, plain } = priceParts(usd);
  if (form === "desktop") {
    return (
      <span className="num lr2-px">
        <span>{lead}</span>
        {zeros ? <span className="sb"><span>{[...zeros].map((digit) => SUBSCRIPT[Number(digit)]).join("")}</span></span> : null}
        {tail ? <span>{tail}</span> : null}
      </span>
    );
  }
  return (
    <>
      <span aria-hidden="true" className="num">
        <span>{lead}</span>
        {zeros ? <sub><span>{zeros}</span></sub> : null}
        {tail ? <span>{tail}</span> : null}
      </span>
      <span className="vh">Price <span>{plain}</span></span>
    </>
  );
}
