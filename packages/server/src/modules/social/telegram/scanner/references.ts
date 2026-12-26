import { COIN_TYPE } from "@blast/core/lib/sui/ids.ts";
import { parseCoinPageKey } from "@blast/core/modules/launchpad-coin/page-key.ts";

function identifier(value: string) {
  if (/^0x[0-9a-f]{64}$/i.test(value)) return value.toLowerCase();
  if (!/^0x[0-9a-fA-F]{1,64}::\w{1,128}::\w{1,128}$/.test(value)) return null;
  const key = parseCoinPageKey(value);
  return key?.kind === "coin-type" && COIN_TYPE.test(key.coinType)
    ? key.coinType
    : null;
}

// Extract an identifier only. Never fetch the user's URL or reuse it in a button.
function linked(token: string) {
  try {
    const url = new URL(
      token.startsWith("https://") ? token : "https://" + token,
    );
    if (url.protocol !== "https:" || url.port || url.username || url.password)
      return null;
    const host = url.hostname.replace(/^www\./, "");
    const path = decodeURIComponent(url.pathname).replace(/\/$/, "");
    const key =
      host === "blast.fun"
        ? /^\/(?:coin|presale)\/([^/]+)$/.exec(path)?.[1]
        : host === "suiscan.xyz"
          ? /^\/mainnet\/coin\/([^/]+)(?:\/holders)?$/.exec(path)?.[1]
          : host === "dexscreener.com"
            ? /^\/sui\/([^/]+)$/.exec(path)?.[1]
            : null;
    return key ? identifier(key) : null;
  } catch {
    return null;
  }
}

export function referenceIn(text: string, links: readonly string[]) {
  for (const link of links) {
    const key = linked(link);
    if (key) return key;
  }
  for (const word of text.split(/\s+/)) {
    const token = word
      .replace(/^[([<"'\x60]+/, "")
      .replace(/[)\]>"'\x60.,!?;]+$/, "");
    const key = token.startsWith("0x")
      ? identifier(token)
      : token.includes(".")
        ? linked(token)
        : null;
    if (key) return key;
  }
  return null;
}
