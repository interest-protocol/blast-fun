import assert from "node:assert/strict";
import test from "node:test";

import { JSDOM } from "jsdom";

const { window } = new JSDOM("<!doctype html>", { url: "https://blast.test/" });
Object.assign(globalThis, { window });

const { profileSectionNavigate } = await import("#web/components/blast-ui/nav.ts");
const { shellAccountMenu } = await import("./shell-account-menu.tsx");

function follow(href: string) {
  let prevented = false;
  profileSectionNavigate(href)({ preventDefault: () => { prevented = true; } });
  return prevented;
}

test("the desktop account menu's Settings opens the profile's Settings tool, as the phone menu does", () => {
  const settings = shellAccountMenu("/@kai").find((item) => item.label === "Settings");
  assert.equal(settings?.href, "/@kai#settings");

  // Elsewhere Next navigates to the profile with its fragment.
  window.history.replaceState(null, "", "/coins/0x2::sui::SUI");
  assert.equal(follow(settings.href), false);

  // On the profile itself Next would swap the fragment without a hashchange, so the tool opens in place.
  window.history.replaceState(null, "", "/@kai");
  let opened = "";
  window.addEventListener("hashchange", () => { opened = window.location.hash; }, { once: true });
  assert.equal(follow(settings.href), true);
  assert.equal(opened, "#settings");
});
