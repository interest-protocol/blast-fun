import assert from "node:assert/strict";
import test from "node:test";
import { profileLinkHandle, profileLinkUrl, type ProfileLinkKind } from "./profile-links.ts";

test("a name, an @name and a pasted address all give the same link; another site's address gives none", () => {
  const cases: [ProfileLinkKind, string, string | null][] = [
    ["telegram", "kai_moreno", "https://t.me/kai_moreno"],
    ["telegram", " @kai_moreno ", "https://t.me/kai_moreno"],
    ["telegram", "https://t.me/kai_moreno?start=1", "https://t.me/kai_moreno"],
    ["telegram", "t.me/joinchat/AbCdEf", null],
    ["telegram", "https://t.me.evil.example/kai_moreno", null],
    ["youtube", "kaitrades", "https://www.youtube.com/@kaitrades"],
    ["youtube", "https://www.youtube.com/@kaitrades/", "https://www.youtube.com/@kaitrades"],
    ["youtube", "youtube.com/channel/UCabcdefghijklmnopqrstuv", "https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv"],
    ["youtube", "https://www.youtube.com/@kaitrades/videos", "https://www.youtube.com/@kaitrades"],
    ["youtube", "https://www.youtube.com/watch?v=dQw4w9WgXcQ", null],
    ["youtube", "https://youtu.be/dQw4w9WgXcQ", null],
    ["pump", "https://pump.fun/profile/9mfofNX81kqDdyXrXrnBf1g3a7yDoygi7ordYqaggN8K", "https://pump.fun/profile/9mfofNX81kqDdyXrXrnBf1g3a7yDoygi7ordYqaggN8K"],
    ["pump", "https://pump.fun/create", null],
    ["pump", "javascript:alert(1)", null],
    ["fomo", "fomo.family/profile/kai", "https://fomo.family/profile/kai"],
    ["fomo", "", null],
  ];
  for (const [kind, input, url] of cases) {
    const handle = profileLinkHandle(kind, input);
    assert.equal(handle && profileLinkUrl(kind, handle), url, `${kind}: ${input}`);
    if (handle) assert.equal(profileLinkHandle(kind, handle), handle, "a saved handle reads back as itself");
  }
});
