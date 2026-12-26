import assert from "node:assert/strict";
import test from "node:test";
import { LIVE_TICKET_TTL_MS, liveBrowserBucket, mintLiveTicket, verifyLiveTicket } from "./live-ticket.ts";

const SECRET = "s".repeat(48);
const ORIGIN = "https://blast.fun";

test("a live ticket verifies once for its origin and only until it expires", () => {
  const now = 1_790_000_000_000;
  const minted = mintLiveTicket(SECRET, ORIGIN, now);
  assert.deepEqual(verifyLiveTicket(SECRET, minted.ticket, ORIGIN, now), { nonce: minted.nonce, expiresAtMs: now + LIVE_TICKET_TTL_MS, origin: ORIGIN });
  assert.equal(verifyLiveTicket(SECRET, minted.ticket, ORIGIN, now + LIVE_TICKET_TTL_MS), null, "expired");
  assert.equal(verifyLiveTicket(SECRET, minted.ticket, "https://evil.test", now), null, "origin bound");
  assert.equal(verifyLiveTicket("t".repeat(48), minted.ticket, ORIGIN, now), null, "other secret");
  const [payload, mac] = minted.ticket.split(".");
  const forged = Buffer.from(JSON.stringify({ v: 1, exp: now + 10 * LIVE_TICKET_TTL_MS, n: minted.nonce, o: ORIGIN })).toString("base64url");
  assert.equal(verifyLiveTicket(SECRET, `${forged}.${mac}`, ORIGIN, now), null, "payload swap");
  // Flip a decoded MAC bit: the last base64url character carries padding bits, so editing it can leave the bytes unchanged.
  const tampered = Buffer.from(mac!, "base64url");
  tampered.writeUInt8(tampered.readUInt8(0) ^ 1, 0);
  assert.equal(verifyLiveTicket(SECRET, `${payload}.${tampered.toString("base64url")}`, ORIGIN, now), null, "MAC tampered");
  for (const junk of ["", ".", "a.b", `${payload}`, `${"x".repeat(300)}.${mac}`]) assert.equal(verifyLiveTicket(SECRET, junk, ORIGIN, now), null);
});

test("live tickets bind a site-specific browser bucket independently of the single-use nonce", () => {
  assert.equal(liveBrowserBucket(SECRET, ORIGIN, "v1.1.id.AA"), liveBrowserBucket(SECRET, ORIGIN, "v1.1.id.AB"));
  assert.notEqual(liveBrowserBucket(SECRET, ORIGIN, "v1.1.id.AA"), liveBrowserBucket(SECRET, ORIGIN, "v1.1.other.AA"));
  const bucket = liveBrowserBucket(SECRET, ORIGIN, "first");
  const mint = (id: string) => mintLiveTicket(SECRET, ORIGIN, Date.now(), id);
  const a = mint(bucket);
  const b = mint(bucket);
  assert.notEqual(a.nonce, b.nonce);
  for (const grant of [a, b]) assert.equal(verifyLiveTicket(SECRET, grant.ticket, ORIGIN)?.browser, bucket);
  assert.notEqual(bucket, liveBrowserBucket(SECRET, ORIGIN, "second"));
  assert.notEqual(bucket, liveBrowserBucket(SECRET, "https://dev.blast.fun", "first"));
  assert.equal(verifyLiveTicket(SECRET, mint("bad").ticket, ORIGIN), null);
});

test("a long site that fits only the original ticket keeps its address budget", () => {
  const origin = `https://${"a".repeat(50)}.${"b".repeat(45)}.test`;
  const bucket = liveBrowserBucket(SECRET, origin, "gate");
  const { ticket, nonce, expiresAtMs } = mintLiveTicket(SECRET, origin, Date.now(), bucket);
  assert.deepEqual(verifyLiveTicket(SECRET, ticket, origin), { nonce, expiresAtMs, origin });
  assert.throws(() => mintLiveTicket(SECRET, origin + "." + "c".repeat(60), Date.now(), bucket), RangeError);
});
