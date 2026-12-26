import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { shortAddress } from "@blast/core/web/format.ts";
import { Avatar } from "../Avatar.tsx";
import { AvatarBall } from "./AvatarBall.tsx";
import { personTone } from "./person-tone.ts";

const ADDRESS = "0x3c54" + "7b".repeat(30);
const face = (props: Parameters<typeof AvatarBall>[0]) => {
  const html = renderToStaticMarkup(<AvatarBall {...props} />);
  return { wallet: html.includes("<svg"), tone: /data-tone="([^"]+)"/.exec(html)?.[1] };
};

test("a wallet nobody is named for shows one sign in one tint, however its address is written", () => {
  const same = { wallet: true, tone: personTone(ADDRESS) };
  assert.deepEqual(face({ name: ADDRESS }), same);
  assert.deepEqual(face({ name: "0x" + ADDRESS.slice(2).toUpperCase() }), same);
  assert.deepEqual(face({ name: shortAddress(ADDRESS), toneKey: ADDRESS }), same);
  assert.deepEqual(face({ name: shortAddress(ADDRESS), toneKey: ADDRESS, tone: "neutral" }), same, "a place cannot recolour it");
});

test("a person keeps their letter, also when their wallet picks the tint", () => {
  assert.equal(face({ name: "0xdead…beef", toneKey: "kai" }).wallet, false, "a name that looks like an address");
  for (const name of ["Kai", "0xDev", "0xdead", "0xdead…beef"]) assert.equal(face({ name, toneKey: ADDRESS }).wallet, false, name);
});

test("one person has one tint on every page: by callsign, with or without its @, beside a display name or as an account's picture", () => {
  const tone = personTone("kai");
  assert.equal(face({ name: "kai" }).tone, tone);
  assert.equal(face({ name: "@Kai" }).tone, tone);
  assert.match(renderToStaticMarkup(<AvatarBall name="@Kai" />), />K</, "the letter is the name's, never the @");
  assert.equal(face({ name: "Kai Moreno", toneKey: "kai" }).tone, tone);
  assert.ok(renderToStaticMarkup(<Avatar accountId="kai" avatarUrl={null} />).includes(`data-tone="${tone}"`));
});

test("every buyer tint's ink reads on a light page", () => {
  const board = readFileSync(new URL("../blast-ui.css", import.meta.url), "utf8");
  const ball = readFileSync(new URL("./AvatarBall.module.css", import.meta.url), "utf8");
  const inks = [...ball.matchAll(/buyer-\w+"\] .*--k-av-fg: var\((--[\w-]+)\)/g)].map(match => match[1]!);
  assert.equal(inks.length, 5);
  assert.equal(new Set(inks).size, 5, "two people with different tints never look alike");
  // The ticker's own inks carry both values; the others are page inks, which every theme sets.
  for (const ink of inks) {
    if (ink.startsWith("--buyer-")) assert.match(board, new RegExp(`${ink}: light-dark\\(`), ink);
    else assert.ok(["--board-cyan-ink", "--board-violet-ink", "--warn"].includes(ink), ink);
  }
});
