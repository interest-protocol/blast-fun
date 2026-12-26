import assert from "node:assert/strict";
import test from "node:test";

import { coinTextIssues, hasSlur, isHighlightable } from "./coin-text-policy.ts";

test("the highlight hides slurs and coins about the founder, and keeps ordinary names", () => {
  const hidden = ["Adeniyi", "The Aden", "TheAdeniyi", "ADEN1YI", "a.d.e.n", "Eman", "EmanAbio", "eman abio", "Abiodun", "Abi0dun", "TheAden", "theEman", "Nigger"];
  for (const name of hidden) assert.equal(isHighlightable({ name, symbol: "COIN" }), false, name);
  assert.equal(isHighlightable({ name: "Moon", symbol: "ADEN" }), false, "the ticker counts too");
  const shown = ["Froggy", "Cadence", "Garden", "Ada", "Batman", "Madeline", null];
  for (const name of shown) assert.equal(isHighlightable({ name, symbol: "COIN" }), true, String(name));
});

test("the highlight hides sexual coins, spelled out or glued, and keeps words that only contain the letters", () => {
  const hidden = ["PornCoin", "P0RN", "p o r n", "s e x", "S3X", "Sexy Cat", "Big Tits", "Nudes", "Hentai Inu", "NSFW",
    "OnlyFans", "Pussy Cat", "FuckCoin", "Milf", "Dicks", "Hoes", "Horny Pepe", "Jerk Off", "XXX", "SexCoin", "DickButt",
    "Blow Job", "Only Fan", "Orgies", "pu55y", "5ex", "Asshole"];
  for (const name of hidden) assert.equal(isHighlightable({ name, symbol: "COIN" }), false, name);
  const shown = ["Essex", "Grape", "Peacock", "Cucumber", "Analysis", "Titan", "Dickens", "Torpedo", "Cockpit", "Shoe",
    "Class", "Assets", "Sextant", "Tamil Finance", "Tamil-Finance", "Prince-Stark", "Top-Ornament", "Milford", "Dik Dik",
    "Jerk Official", "Bass Coin", "Agent 47"];
  for (const name of shown) assert.equal(isHighlightable({ name, symbol: "COIN" }), true, name);
});

test("the highlight hides a sexual word split by a separator, and keeps real words a separator joins", () => {
  const hidden = ["Po-rn", "Fu-ck", "Fu.ck", "Hen-tai", "Pus_sy", "Po-rnCoin", "SuperFu-ck", "P0-rn"];
  for (const name of hidden) assert.equal(isHighlightable({ name, symbol: "COIN" }), false, name);
  const shown = ["Tamil-Finance", "Prince-Stark", "Top-Ornament", "Essex", "Sussex", "Scunthorpe", "Cockburn", "Hancock",
    "Assassin", "Arsenal", "Therapist", "Analog", "Canal", "Titanic", "Cumulus", "Grapes", "Rapeseed", "Uranus",
    "Princeton", "Sexton", "U S A", "Windows 7", "Area 51"];
  for (const name of shown) assert.equal(isHighlightable({ name, symbol: "COIN" }), true, name);
});

test("the form refuses a slur in a name or ticker and lists leave the same coin out, and a word that only holds the letters stays", () => {
  const refused = (name: string, symbol: string) => coinTextIssues({ name, symbol, tagline: "" }).length > 0;
  const slurs = [["Mysten Fags", "COIN"], ["Coin", "F4GS"], ["F.a.g", "COIN"], ["Faggots", "COIN"], ["Chink", "COIN"], ["Tranny", "COIN"], ["Trannies", "COIN"],
    ["Niggaonsui", "COIN"], ["Chicken", "NIGGGGA"]] as const;
  for (const [name, symbol] of slurs) assert.deepEqual([hasSlur({ name, symbol }), refused(name, symbol)], [true, true], `${name} ${symbol}`);
  const clean = [["Fagus Tree", "COIN"], ["Chinkapin", "COIN"], ["Snigger", "COIN"], ["Enig-Gate", "COIN"], ["Spice", "SPICY"], ["Spices", "COIN"], ["Fa Ga", "AAAA"]] as const;
  for (const [name, symbol] of clean) assert.deepEqual([hasSlur({ name, symbol }), refused(name, symbol)], [false, false], `${name} ${symbol}`);
  assert.equal(hasSlur({ name: null, symbol: null }), false);
});
