const short = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3, roundingMode: "trunc", signDisplay: "always" });

/**
 * A range under the chart with its move, as "1D+5.00%" or "1W+698%": its name, then the price change its label reads out,
 * shortened from 10% on as a phone's tile writes it. A wide row shows the name alone. Undefined without such a range.
 */
export function rangeMove(root: ParentNode, range = "24h"): string | undefined {
  const label = root.querySelector(`[data-return-window="${range}"]`)?.getAttribute("aria-label");
  if (!label) return undefined;
  const name = /^Show (\S+)/.exec(label)?.[1] ?? "";
  const move = /Price change (\S+)/.exec(label)?.[1] ?? "";
  if (move === "unavailable") return `${name}—`;
  const percent = Number(move.replace("−", "-").replace(/[%,]/g, ""));
  return name + (Math.abs(percent) < 10 ? move : `${short.format(percent).replace("-", "−")}%`);
}

export const rangeMoves = (root: ParentNode): string[] =>
  [...root.querySelectorAll<HTMLElement>("[data-return-window]")].map(({ dataset }) => rangeMove(root, dataset.returnWindow)!);
