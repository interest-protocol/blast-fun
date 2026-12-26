import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { linkTip } from "./link-tip.ts";

describe("linkTip", () => {
  it("names the link and shows where it goes, as people type it", () => {
    assert.equal(linkTip("Website", "https://www.meridian.finance/"), "Website: meridian.finance");
    assert.equal(linkTip("Docs", "https://docs.meridian.finance/intro/"), "Docs: docs.meridian.finance/intro");
    assert.equal(linkTip("Telegram", "https://t.me/meridianfx"), "Telegram: t.me/meridianfx");
    assert.equal(linkTip("Copy link", "https://blast.fun/c/7Qm2xK"), "Copy link: blast.fun/c/7Qm2xK");
  });

  it("shows an X link as its handle", () => {
    assert.equal(linkTip("X", "https://x.com/meridianfx"), "X: @meridianfx");
    assert.equal(linkTip("X", "https://twitter.com/meridianfx"), "X: @meridianfx");
  });

  it("keeps a port, drops a query, and clips a long address", () => {
    assert.equal(linkTip("Copy link", "http://localhost:3000/c/7Qm2xK?ref=me"), "Copy link: localhost:3000/c/7Qm2xK");
    const long = linkTip("Docs", "https://docs.meridian.finance/guides/getting-started/launching-your-first-coin");
    assert.equal(long, "Docs: docs.meridian.finance/guides/getting-st…");
    assert.equal(Array.from(long.slice("Docs: ".length)).length, 40);
  });

  it("shows a handle only for a plain one-segment X profile", () => {
    assert.equal(linkTip("X", "https://x.com/i/communities/1"), "X: x.com/i/communities/1");
    assert.equal(linkTip("X", "https://x.com/@foo"), "X: x.com/@foo");
  });

  it("falls back to the name alone when the address does not parse", () => {
    assert.equal(linkTip("Website", "not a url"), "Website");
  });
});
