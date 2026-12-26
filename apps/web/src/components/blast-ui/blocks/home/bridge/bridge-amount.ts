/** Keep five significant digits without rounding a spend up or dropping small values to zero. */
export function shortBridgeAmount(text: string): string {
  const match = /^([\d,]*)\.(\d+)$/.exec(text);
  if (!match) return text;
  const whole = match[1]!;
  const fraction = match[2]!;
  const digits = whole.replaceAll(",", "").replace(/^0+/, "").length;
  const places = digits ? Math.max(0, 5 - digits) : Math.max(0, fraction.search(/[1-9]/)) + 5;
  if (fraction.length <= places) return text;
  const tail = fraction.slice(0, places).replace(/0+$/, "");
  return (whole || "0") + (tail ? "." + tail : "");
}
