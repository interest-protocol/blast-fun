import "server-only";

import { cache } from "react";

import { coinNameRead, coinNameSchema } from "@blast/core/modules/social/contracts/coin-names.ts";
import { boundedPageText, type BackendPageReadDependencies, readPrivateBackendPage } from "./private-page-read.ts";

/** Only the name and its end: a field a newer backend adds must not make the link a missing page. */
const linkedCoin = coinNameRead.pick({ name: true }).strip();

/**
 * The coin a `/coin/<name>` link points at (`contracts/coin-names.ts`), or null
 * when nobody owns that name. Only a param that is not already a coin key gets
 * here, so ordinary coin links cost nothing; the backend shares the answer for
 * 30 seconds across every visitor.
 */
export const coinKeyForName = cache(async (raw: string, dependencies?: BackendPageReadDependencies): Promise<string | null> => {
  let value: string;
  try {
    value = decodeURIComponent(raw).toLowerCase();
  } catch {
    return null;
  }
  if (!coinNameSchema.safeParse(value).success || value.startsWith("0x")) return null;
  try {
    const response = await readPrivateBackendPage(`/api/launchpad/coin-names/${value}`, dependencies);
    const { name } = linkedCoin.parse(JSON.parse(await boundedPageText(response, 4_096, "Coin name read unavailable")));
    // The backend may share its answer a moment past the name's end.
    return name && name.ends_at_ms > Date.now() ? name.coin_key : null;
  } catch {
    // An unreadable name is a missing page, not a server error.
    return null;
  }
});
