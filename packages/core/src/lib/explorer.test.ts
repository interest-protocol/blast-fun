import assert from "node:assert/strict";
import test from "node:test";

import { explorerUrl } from "./explorer.ts";

const DIGEST = "BMwg3HvPTPQaKr9Lnk5jjNkw1bseCftzVgdaGksass4W";
const ID = `0x${"ab".repeat(32)}`;
const COIN = `${ID}::blast::BLAST`;

test("each explorer opens the right page for a transaction, account, object and coin", () => {
  assert.deepEqual(
    (["tx", "account", "object", "coin"] as const).map((page) => [
      explorerUrl("suiscan", page, page === "tx" ? DIGEST : page === "coin" ? COIN : ID),
      explorerUrl("suivision", page, page === "tx" ? DIGEST : page === "coin" ? COIN : ID),
    ]),
    [
      [`https://suiscan.xyz/mainnet/tx/${DIGEST}`, `https://suivision.xyz/txblock/${DIGEST}`],
      [`https://suiscan.xyz/mainnet/account/${ID}`, `https://suivision.xyz/account/${ID}`],
      [`https://suiscan.xyz/mainnet/object/${ID}`, `https://suivision.xyz/object/${ID}`],
      [`https://suiscan.xyz/mainnet/coin/${COIN}`, `https://suivision.xyz/coin/${COIN}`],
    ],
  );
});

test("a malformed value never becomes a link", () => {
  for (const [page, value] of [["tx", "../x"], ["account", "0xzz"], ["object", ""], ["coin", "0x2::sui"], ["coin", `${COIN}<x>`]] as const) {
    assert.equal(explorerUrl("suivision", page, value), null, `${page} ${value}`);
  }
});
