import assert from "node:assert/strict";
import test from "node:test";

import { issueGateCookie, rotatingGateKeys } from "@blast/core/lib/web-security/gate-cookie.ts";

import type { GateConfig } from "../web-config.ts";
import { apiGateVerdict } from "./api-gate.ts";
import { guestCoinRead, isGuestCoinRead } from "./guest-coin-reads.ts";

const keys = rotatingGateKeys("gate-secret-that-is-at-least-32-characters", null);
const on: GateConfig = { keys, cronSecret: null, guestCoinReads: true };
const off: GateConfig = { ...on, guestCoinReads: false };
const LIST = "https://www.blast.test/api/launchpad/market/pads/coins";
const COIN = `${LIST}/0x${"a".repeat(64)}`;

const ASKED = [
  LIST, `${LIST}?limit=100&offset=500&sort=new&pad=blast&status=bonding`, `${LIST}?q=${"a".repeat(32)}`, `${LIST}?coin_type=0x2::sui::SUI`,
  COIN, `${COIN}/candles?interval=1m&limit=500`, `${COIN}/candles?interval=1h&from=1&to=2&limit=1`, `${COIN}/trades?limit=100&before=1-2-3`, `${COIN}/trades`, `${COIN}/holders?limit=20`,
];
const REFUSED = [
  `${LIST}?limit=101`, `${LIST}?offset=501`, `${LIST}?offset=1e2`, `${LIST}?q=${"a".repeat(33)}`, `${LIST}?q=${encodeURIComponent("\u00e9".repeat(17))}`,
  `${LIST}?limit=1&limit=2`, `${LIST}?at=5`, `${LIST}?_=1`, `${LIST}/`, `${COIN}?limit=1`, `${COIN}/holders?before=1`,
  `${COIN}/candles`, `${COIN}/candles?interval=1m`, `${COIN}/candles?interval=1m&limit=501`, `${COIN}/candles?interval=1m&limit=1&at=5`,
  `${COIN}/other`, `${COIN}/trades/x`, `${LIST}/0x2`, `${LIST}/${"A".repeat(64)}`, `${LIST}/..%2f..%2fstatus`,
  "https://www.blast.test/api/launchpad/market/status", `https://www.blast.test/api/launchpad/market/coins/0x${"a".repeat(64)}::a::A`, "https://www.blast.test/api/social/me",
];

test("a guest reads only the app's coin calls, with bounded questions", () => {
  for (const url of ASKED) {
    assert.ok(guestCoinRead(new URL(url)), url);
    assert.deepEqual(apiGateVerdict(new Request(url), { gate: on }), { kind: "exempt", exemption: "guest-coin-read" }, url);
    assert.equal(apiGateVerdict(new Request(url), { gate: off }).kind, "refuse", `off: ${url}`);
    for (const method of ["HEAD", "POST", "DELETE"]) assert.equal(apiGateVerdict(new Request(url, { method }), { gate: on }).kind, "refuse", `${method} ${url}`);
  }
  for (const url of REFUSED) assert.equal(apiGateVerdict(new Request(url), { gate: on }).kind, "refuse", url);
});

test("a reader with a cookie is no guest, and may still ask everything", () => {
  const cookie = issueGateCookie(new Request(LIST), keys).split(";")[0]!;
  const withCookie = (url: string, value = cookie) => new Request(url, { headers: { cookie: value } });
  assert.ok(isGuestCoinRead(new Request(LIST), on));
  assert.ok(isGuestCoinRead(withCookie(LIST, "__Host-blast_gate=made-up"), on));
  assert.equal(isGuestCoinRead(withCookie(LIST), on), false);
  assert.equal(isGuestCoinRead(new Request(LIST), off), false);
  assert.equal(apiGateVerdict(withCookie(`${LIST}?offset=5000`), { gate: on }).kind, "pass");
});
