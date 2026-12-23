import assert from "node:assert/strict";
import { readdir, readFile, stat } from "node:fs/promises";
import test from "node:test";

/**
 * R3-12-AC-10: the Feel layer writes nothing onto `window` and wraps no global
 * function, and sound costs nothing until a reader turns it on. Checked over the
 * layer's own sources.
 */

const HERE = new URL("./", import.meta.url);

async function sources(): Promise<readonly Readonly<{ name: string; text: string }>[]> {
  const names = (await readdir(HERE)).filter((name) => /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name));
  return Promise.all(names.map(async (name) => ({ name, text: await readFile(new URL(name, HERE), "utf8") })));
}

test("R3-12-AC-10: no window assignment, no wrapped global, no exported feelSound", async () => {
  const files = await sources();
  assert.ok(files.length >= 10, "the layer's sources were read");
  for (const { name, text } of files) {
    assert.doesNotMatch(text, /\bwindow\.[A-Za-z_$][\w$]*\s*=(?!=)/, `${name} assigns onto window`);
    assert.doesNotMatch(text, /\bwindow\[[^\]]+\]\s*=(?!=)/, `${name} wraps a global by name`);
    assert.doesNotMatch(text, /feelSound/, `${name} exports the lab's feelSound`);
  }
});

test("a page that plays nothing loads none of the player", async () => {
  // The provider, its switches and the Sound button ship with every page; the player and the clip table must not.
  for (const { name, text } of await sources()) {
    if (!["FeelProvider.tsx", "feel-play.ts", "index.ts", "sound-levels.ts", "sound-status.ts", "feel-sound-pref.ts"].includes(name)) continue;
    const loaded = [...text.matchAll(/^(?:import|export) (?!type)[^;]*? from "([^"]+)";/gm)].map(([, from]) => from);
    assert.deepEqual(loaded.filter((from) => /feel-mount|sound-player|sound-clips|trade-sound|coin-sounds|sound-turn/.test(from!)), [], name);
  }
});

test("the shipped sound files stay small", async () => {
  const size = async (name: string) => (await stat(new URL(`../../../public/audio/${name}`, HERE))).size;
  assert.ok(await size("blast-kaching.mp3") < 80_000);
  assert.ok(await size("blast-drawer.mp3") < 15_000);
});
