import assert from "node:assert/strict";
import test from "node:test";

import { browserConnectivity } from "./connectivity.ts";

test("an answer of our own proves the browser's offline wrong, until it says offline again", (t) => {
  const network = { onLine: false };
  const browser = Object.assign(new EventTarget(), { navigator: network });
  const before = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { value: browser, configurable: true });
  t.after(() => {
    if (before) Object.defineProperty(globalThis, "window", before);
    else Reflect.deleteProperty(globalThis, "window");
  });
  const heard: boolean[] = [];
  const stop = browserConnectivity.subscribe(() => heard.push(browserConnectivity.online()));
  assert.equal(browserConnectivity.online(), false);

  const early = browserConnectivity.asking();
  browserConnectivity.asking()(null);
  assert.deepEqual(heard, [], "a cancelled request says nothing");
  browserConnectivity.asking()(true);
  browserConnectivity.asking()(true);
  assert.deepEqual(heard, [true], "told once: the live prices start");

  browser.dispatchEvent(new Event("offline"));
  assert.deepEqual(heard, [true, false], "a new loss counts again");
  early(true);
  assert.equal(browserConnectivity.online(), false, "an answer to a request from before that loss");

  browserConnectivity.asking()(true);
  browserConnectivity.asking()(false);
  assert.deepEqual(heard.splice(2), [true, false], "a request that can't get through takes the proof back");

  network.onLine = true;
  browser.dispatchEvent(new Event("online"));
  browserConnectivity.asking()(true);
  assert.deepEqual(heard, [true, false, true], "an answer while online says nothing new");

  let after = () => {};
  const remover = browserConnectivity.subscribe(() => after());
  after = browserConnectivity.subscribe(() => assert.fail("removed by the listener before it"));
  browser.dispatchEvent(new Event("online"));
  heard.pop();
  remover();
  stop();
  browser.dispatchEvent(new Event("offline"));
  assert.equal(heard.length, 3);

  network.onLine = false;
  browserConnectivity.asking()(true);
  assert.equal(browserConnectivity.online(), true, "proven before anybody listens");
  browser.dispatchEvent(new Event("offline"));
  assert.equal(browserConnectivity.online(), false);
});
