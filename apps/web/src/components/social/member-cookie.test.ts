import assert from "node:assert/strict";
import test from "node:test";

import { clearMemberCookie, hasMemberCookie, setMemberCookie } from "./member-cookie.ts";

/** A document's cookie jar: each write sets or deletes one name, like a browser's. */
function jar() {
  const values = new Map<string, string>();
  const writes: string[] = [];
  return {
    writes,
    get cookie() {
      return [...values].map(([name, value]) => `${name}=${value}`).join("; ");
    },
    set cookie(line: string) {
      writes.push(line);
      const [pair] = line.split(";");
      const [name, value] = pair!.split("=") as [string, string];
      if (/Max-Age=0/.test(line)) values.delete(name);
      else values.set(name, value);
    },
  };
}

test("sign-in sets blast_member for a year and each later load renews it; sign-out clears it", () => {
  const doc = jar();
  setMemberCookie(doc, "https:");
  setMemberCookie(doc, "https:");
  assert.equal(doc.writes.length, 2, "a restored session restarts the cookie's year");
  assert.match(doc.writes[1]!, /^blast_member=1; Path=\/; Max-Age=31536000; SameSite=Lax; Secure$/);
  assert.equal(hasMemberCookie(doc), true);
  clearMemberCookie(doc, "https:");
  assert.equal(hasMemberCookie(doc), false);
  const local = jar();
  setMemberCookie(local, "http:");
  assert.doesNotMatch(local.writes[0]!, /Secure/, "a local http dev server still keeps it");
});

test("a blocked cookie jar neither throws nor reads as signed in", () => {
  const blocked = { get cookie(): string { throw new Error("blocked"); }, set cookie(_: string) { throw new Error("blocked"); } };
  assert.doesNotThrow(() => setMemberCookie(blocked, "https:"));
  assert.doesNotThrow(() => clearMemberCookie(blocked, "https:"));
  assert.equal(hasMemberCookie(blocked), false);
  const near = jar();
  near.cookie = "blast_member_x=1";
  assert.equal(hasMemberCookie(near), false, "only the exact name counts");
});
