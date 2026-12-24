/**
 * Whether a request asks for a phone's document: a rendering hint for the first frame only. Keep both layouts for
 * tablets, narrow desktop windows and unknown clients. Never use this for data access.
 */
export function phoneDocument(request: Headers): boolean {
  const width = Number(request.get("sec-ch-viewport-width"));
  if (Number.isFinite(width) && width > 0) return width <= 760;
  const mobile = request.get("sec-ch-ua-mobile");
  if (mobile === "?1" || mobile === "?0") return mobile === "?1";
  return /\b(?:iPhone|iPod)\b|\bAndroid\b.*\bMobile\b/i.test(request.get("user-agent") ?? "");
}
