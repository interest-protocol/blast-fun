import assert from "node:assert/strict";
import { test } from "node:test";

import {
  NOTIFICATION_KINDS,
  socialNotificationPageSchema,
  socialNotificationWirePageSchema,
} from "./notifications.ts";

const row = (over: Record<string, unknown> = {}) => ({
  id: "12",
  kind: "graduated",
  title: "MEME graduated",
  sub: "Now trading on Bluefin",
  occurred_at_ms: 1_789_990_000_000,
  href: "/coin/0x" + "a".repeat(64),
  read: false,
  actor: null,
  presale: null,
  coin: null,
  ...over,
});

const page = (items: readonly unknown[]) => ({ items, next_cursor: null, unread_count: 0 });

test("the published schema holds the server to the exact shape", () => {
  assert.equal(socialNotificationPageSchema.safeParse(page([row()])).success, true);
  // A kind the server invented is a server bug, and this is where it is caught.
  assert.equal(socialNotificationPageSchema.safeParse(page([row({ kind: "wen_moon" })])).success, false);
  assert.equal(socialNotificationPageSchema.safeParse(page([row({ spare: 1 })])).success, false);
});

test("a browser keeps the page when one row is from a newer bundle", () => {
  // The cost of strictness here used to be the whole page: a kind added while
  // a tab was open blanked notifications until a reload (Jose, 2026-12-04:
  // a response schema rejects only wrong fields).
  const decoded = socialNotificationWirePageSchema.parse(page([
    row({ id: "13", kind: "wen_moon", title: "Something this bundle cannot draw" }),
    row({ id: "12" }),
  ]));
  assert.deepEqual(decoded.items.map((item) => item.id), ["12"], "the unknown kind costs its own row only");

  // An added field is additive, so it costs nothing at all.
  const extended = socialNotificationWirePageSchema.parse(page([row({ venue: "bluefin" })]));
  assert.equal(extended.items.length, 1);
  assert.equal(extended.items[0]!.kind, "graduated");
});

test("a row this bundle knows is never dropped by accident", () => {
  for (const kind of NOTIFICATION_KINDS) {
    const decoded = socialNotificationWirePageSchema.parse(page([row({ kind })]));
    assert.equal(decoded.items.length, 1, `${kind} survives the reader`);
  }
});
