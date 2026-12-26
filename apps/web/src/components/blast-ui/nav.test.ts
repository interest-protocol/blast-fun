import assert from "node:assert/strict";
import test from "node:test";

import { isHomePath, isListPage, pageLabel, profileCallsignOf, profilePath, shellNavKeyFor } from "./nav.ts";

test("UI-01: the current rail item, from the browser's path or the server's rewrite target", () => {
  assert.equal(shellNavKeyFor("/", null), "home");
  assert.equal(shellNavKeyFor("/feed", null), "home");
  // V2: Launch is its own item; coins and their list belong to Home; presales have no item.
  assert.equal(shellNavKeyFor("/launch", null), "launch");
  assert.equal(shellNavKeyFor("/coin/0xabc", null), "home");
  assert.equal(shellNavKeyFor("/presale", null), null);
  assert.equal(shellNavKeyFor("/leaderboard", null), "leaderboard");
  assert.equal(shellNavKeyFor("/leaderboard", "kai"), "leaderboard");
  assert.equal(pageLabel("/leaderboard"), "Leaderboard");
  assert.equal(shellNavKeyFor("/settings", "kai"), "profile");
  assert.equal(shellNavKeyFor("/invites", "kai"), "profile");
  assert.equal(shellNavKeyFor("/settings/wallets", "kai"), "profile");
  assert.equal(shellNavKeyFor("/notifications", "kai"), "alerts");
  assert.equal(shellNavKeyFor("/@kai", "kai"), "profile");
  assert.equal(shellNavKeyFor("/crew/kai", "kai"), "profile");
  // Someone else's profile (or any profile for a visitor) belongs to Home, as the design's navKey places it (UI-06).
  assert.equal(shellNavKeyFor("/@nova", "kai"), "home");
  assert.equal(shellNavKeyFor("/@kai", null), "home");
  // Another page: no current item.
  assert.equal(shellNavKeyFor("/sign-in", "kai"), null);
  assert.equal(shellNavKeyFor(null, "kai"), null);
});

test("UI-01 (OA-4): profile links are /@<callsign>; only a callsign-shaped segment is a profile", () => {
  assert.equal(profilePath("kai"), "/@kai");
  assert.equal(profileCallsignOf("/@kai"), "kai");
  assert.equal(profileCallsignOf("/crew/kai_01"), "kai_01");
  assert.equal(profileCallsignOf("/%40kai"), null);
  assert.equal(profileCallsignOf("/@kai/calls"), null);
  assert.equal(profileCallsignOf("/@K"), null);
  assert.equal(profileCallsignOf("/@%E0%A4%A"), null);
  assert.equal(isHomePath("/"), true);
  assert.equal(isHomePath("/feed"), true);
  assert.equal(isHomePath("/settings"), false);
});

test("a page that is a list gets the wide column, a form or a text keeps the narrow one", () => {
  for (const path of ["/claims", "/invites", "/history", "/vesting", "/@kai", "/crew/kai", "/wallet/0x1"]) assert.equal(isListPage(path), true, path);
  for (const path of [null, "/", "/settings", "/leaderboard", "/vesting/new", "/vesting/0x1", "/airdrop", "/launch", "/coin/0x1"]) assert.equal(isListPage(path), false, String(path));
});

test("the removed posts route is not a Home destination", () => {
  assert.equal(shellNavKeyFor("/posts", null), null);
  assert.equal(isHomePath("/posts"), false);
});


test("a permanent launch URL stays under Home across graduation", () => {
  assert.equal(shellNavKeyFor("/coin/0x123", null), "home");
});

test("every page path resolves to the same rail item and Home check, browser path or rewrite target", () => {
  const rows: readonly (readonly [string | null, ReturnType<typeof shellNavKeyFor>, boolean])[] = [
    ["/", "home", true],
    ["/feed", "home", true],
    ["/feed/", null, false],
    ["/presale", null, false],
    ["/launch", "launch", false],
    ["/notifications", "alerts", false],
    ["/notifications/x", "alerts", false],
    ["/settings", "profile", false],
    ["/settings/x", "profile", false],
    ["/invites", "profile", false],
    ["/@kai", "profile", false],
    ["/@kai/", "profile", false],
    ["/crew/kai", "profile", false],
    ["/crew/kai/", "profile", false],
    ["/crew/kai/followers", null, false],
    ["/@nova", "home", false],
    ["/coin/x", "home", false],
    ["/x", null, false],
    [null, null, false],
  ];
  for (const [path, key, home] of rows) {
    assert.equal(shellNavKeyFor(path, "kai"), key, String(path));
    assert.equal(isHomePath(path), home, String(path));
  }
});

test("the tools behind More are their own items: Vesting with its schedules, Airdrop, History", () => {
  assert.equal(shellNavKeyFor("/vesting", null), "vesting");
  assert.equal(shellNavKeyFor("/vesting/new", null), "vesting");
  assert.equal(shellNavKeyFor("/airdrop", null), "airdrop");
  assert.equal(shellNavKeyFor("/history", null), "profile");
  assert.equal(pageLabel("/history"), "History");
  assert.equal(pageLabel("/airdrop"), "Airdrop");
});
