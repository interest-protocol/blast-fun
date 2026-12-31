import {
  amtExact,
  atLeastPow10,
  divideExact,
  exactAtoms,
  exactDecimal,
  fixedExact,
  groupDigits,
  groupedExact,
  numShortExact,
  qtyExact,
  shiftExact,
  subscriptZeros,
  subtractExact,
  unitsAt,
  type Exact,
} from "@blast/core/lib/exact-amount.ts";

/** The site's subscript-zero rule (`0.0000812` → `0.0₄812`), shared with the coin-quoted prices in core. */
export { subscriptZeros };

/**
 * A short figure for a tight row (`1.24M`, `47,619`, `4,239.83`, `0.000556`)
 * that never reads a nonzero amount as zero. Null when the atoms or decimals are unknown.
 */
export function compactFigure(atoms: string | null | undefined, decimals: number | null): string | null {
  const amount = exactAtoms(atoms, decimals);
  if (amount === null) return null;
  return atLeastPow10(amount, 0) ? qtyExact(amount) : amtExact(amount);
}

/** What a wallet holds, short like `compactFigure` but rounded down: typed back, it never asks for more than there is. */
export function balanceFigure(atoms: bigint, decimals: number): string {
  const amount = { n: atoms, scale: decimals };
  return atLeastPow10(amount, 0) ? qtyExact(amount, "floor") : amtExact(amount, "floor");
}

/** A JavaScript number as a plain decimal, never in exponent form: `1.2e-7` → `0.00000012`. */
export function numberDecimal(value: number): string {
  const [mantissa = "0", power = "0"] = value.toExponential().split("e");
  const digits = mantissa.replace(".", "").replace("-", "");
  const point = Number(power) + 1;
  const sign = value < 0 ? "-" : "";
  if (point <= 0) return `${sign}0.${"0".repeat(-point)}${digits}`;
  return `${sign}${point >= digits.length ? digits.padEnd(point, "0") : `${digits.slice(0, point)}.${digits.slice(point)}`}`;
}

export const COMPACT_TICKER_MIN = 1_000_000;

/** Keep the ticker brief and expose quote precision in the trade description. */
export function tickerAmount(amount: number, symbol: string, display: "standard" | "compact" | "detail" = "standard"): string {
  if (display === "detail") return `${amount.toLocaleString("en-US", { maximumFractionDigits: 9 })} ${symbol}`;
  // Leave room for the traded symbol on a phone. Keep the unshortened amount in the trade description.
  if (display === "compact" && amount >= COMPACT_TICKER_MIN) {
    const value = exactDecimal(numberDecimal(amount));
    if (value) return `${numShortExact(value)} ${symbol}`;
  }
  const maximumFractionDigits = amount >= 100 ? 0 : amount < 0.05 ? 9 : 1;
  return `${amount.toLocaleString("en-US", { maximumFractionDigits })} ${symbol}`;
}

/** Display precision only. Inspection and every calculation retain the original decimal. */
export function readablePrice(raw: string): string {
  const value = exactDecimal(raw);
  if (!value) return "—";
  if (value.n === 0n) return "0";
  if (atLeastPow10(value, 0)) return groupedExact(value, 2);
  const zeros = Math.max(0, value.scale - value.n.toString().length);
  const rounded = fixedExact(value, Math.max(4, zeros + 3))
    .replace(/0+$/, "")
    .replace(/\.$/, "");
  return subscriptZeros(rounded);
}

const LEVEL_DIGITS = 5;
const LEVEL_DOLLARS = new Intl.NumberFormat("en-US", { notation: "compact", style: "currency", currency: "USD", maximumSignificantDigits: 21 });

/** A price or market cap picked on a plot in a few digits, as a plain decimal. `levelFigure` shows every one of them. */
export function levelDecimal(value: number): string {
  return numberDecimal(Number(value.toPrecision(LEVEL_DIGITS)));
}

/** The words for a level someone set, never rounded: `$4.9623M`, `$1.2345`, `$0.0050123`, or `0.0021` in the coin it trades in. */
export function levelFigure(raw: string, dollars: boolean): string {
  // As text: a number would lose the digits after the sixteenth.
  if (dollars && Number(raw) >= 1_000) return LEVEL_DOLLARS.format(raw as `${number}`);
  const value = exactDecimal(raw);
  if (!value) return "—";
  const figure = subscriptZeros(groupedExact(value, value.scale));
  return dollars ? `$${Number(raw) < 1 ? figure : wholeCents(figure)}` : figure;
}

/** Cents take two places or none: `101.4` reads `101.40`, while `5`, `0.36` and `0.0125` stay as they are. */
export function wholeCents(amount: string): string {
  return /\.\d$/.test(amount) ? `${amount}0` : amount;
}

/**
 * A dollar total (volume, market cap, FDV, a trade, a P&L): compact from $1,000 (`$1.2K`, `$48.2M`, `$1.84B`), cents
 * from $1 (`$101.40`, `$5`), meaningful digits from a cent to a dollar (`$0.36`), and in cents below one, as core's `cents` writes it:
 * `$0.01` from half a cent, `<$0.01` under it, never `$0`. Unit prices use `readableUsdPrice`: subscript zeros are
 * for tiny prices only.
 */
export function readableUsd(raw: string): string {
  const value = exactDecimal(raw);
  if (!value) return "—";
  if (value.n !== 0n && !atLeastPow10(value, -2)) return unitsAt(value, 2, "half-up") === 0n ? "<$0.01" : "$0.01";
  if (atLeastPow10(value, 3)) return `$${numShortExact(value)}`;
  return `$${wholeCents(atLeastPow10(value, 0) ? groupedExact(value, 2) : readablePrice(raw))}`;
}

/**
 * A headline dollar figure such as a market cap: `readableUsd`, in whole dollars from $10 to $1K, so
 * `$457.97` reads `$458` beside `$1.3K`. It never rounds up to the $1K milestone: `$999.60` reads `$999`.
 */
export function readableUsdWhole(raw: string): string {
  const value = exactDecimal(raw);
  if (!value || !atLeastPow10(value, 1) || atLeastPow10(value, 3)) return readableUsd(raw);
  const whole = groupedExact(value, 0);
  return `$${whole === "1,000" ? groupedExact(value, 0, "floor") : whole}`;
}

/** A unit price in dollars: `$1,234.56`, `$0.36`, `$0.0₄812`. */
export function readableUsdPrice(raw: string): string {
  const price = readablePrice(raw);
  return price === "—" ? price : `$${price}`;
}

/**
 * A gain's direction and percent over what was paid: the one rule for the coin page and the profile. Pass the cost
 * before its rounding to cents, or a small position reads several points off. Digits are cut, so a gain never rounds
 * up to a milestone: tenths under 100%, whole percents from there, and `<0.1%` for a real move below a tenth. Null
 * when nothing was paid.
 */
export function gainOver(value: Exact, cost: Exact): Readonly<{ dir: "up" | "down" | "flat"; pct: string; move: Exact }> | null {
  const gain = subtractExact(value, cost);
  const move = gain ?? subtractExact(cost, value);
  const ratio = move && divideExact(move, cost, 3);
  if (!move || !ratio) return null;
  if (move.n === 0n) return { move, dir: "flat", pct: "0.0%" };
  const places = atLeastPow10(ratio, 0) ? 0 : 1;
  const percent = ratio.n === 0n ? "<0.1" : groupDigits(fixedExact(shiftExact(ratio, -2), places, "floor"));
  return gain ? { move, dir: "up", pct: `+${percent}%` } : { move, dir: "down", pct: `−${percent}%` };
}
