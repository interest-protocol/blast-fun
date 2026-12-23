/** What the sell burn note says: the rule, then what sells have set aside to burn when the page knows. */
export function sellBurnNote({ rate, symbol, burned }: Readonly<{ rate: string; symbol: string; burned: string | null }>): string {
  const rule = `Curve sells burn ${rate} of the $${symbol} sold, after fees.`;
  return burned === null ? rule : `${rule} ${burned} set aside so far, burned at graduation.`;
}
