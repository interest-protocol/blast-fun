import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { personTone } from "../../kit/person-tone.ts";
import { TraderTag } from "./wallet-concepts.tsx";
import { onlyWallet } from "./only-wallet.ts";
import type { SignalFill } from "./TraderSignals.tsx";

const [ONE, TWO] = ["7b", "1c"].map(pair => "0x" + pair.repeat(32)) as [string, string];
const fill = (trader?: string | null): SignalFill => ({ side: "buy", group: "Whale", timestampMs: 1, trader });
const tone = (fills: SignalFill[]) =>
  /data-tone="([^"]+)"/.exec(renderToStaticMarkup(<TraderTag side="buy" wallet={onlyWallet(fills)} />))?.[1];

test("a trader mark wears its wallet's own colour, and none for several or unknown wallets", () => {
  assert.equal(tone([fill(ONE)]), personTone(ONE));
  assert.equal(tone([fill(ONE), fill(ONE)]), personTone(ONE));
  assert.equal(tone([fill(ONE), fill(TWO)]), undefined);
  assert.equal(tone([fill(ONE), fill(null)]), undefined);
  assert.equal(tone([fill()]), undefined);
});
