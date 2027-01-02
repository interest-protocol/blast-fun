import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";
import { homeHeaderFocus } from "./home-header-focus.ts";

installTestDom();

test("focus follows each part of the fallback header to the board's own, when that part has come", (t) => {
  // What `hidden` covers has no boxes, as in a browser.
  t.mock.method(Element.prototype, "getClientRects", function (this: Element) { return this.closest("[hidden]") ? [] : [{}]; });
  Object.assign(globalThis, { CSS: { escape: (text: string) => text } });
  document.body.innerHTML = `<div id="fallback"><div id="top"><a href="/" aria-label="Blast home">B</a></div><nav id="tabs"><button aria-label="Search">S</button></nav></div><main></main>`;
  const at = (selector: string) => document.querySelector<HTMLElement>(selector)!;
  const step = homeHeaderFocus(at("#fallback"), () => [...document.querySelectorAll<HTMLElement>("[data-phone-home]")]);

  at("#top a").focus();
  step();
  assert.equal(document.activeElement, at("#top a"), "nothing has come yet");

  // The board's element arrives first and hides the top bar. Its own header is still on its way.
  at("main").innerHTML = "<div data-phone-home></div>";
  at("#top").hidden = true;
  step();
  at("#top a").blur();
  at("[data-phone-home]").innerHTML = `<a href="/" aria-label="Blast home">B</a>`;
  step();
  assert.equal(document.activeElement, at("[data-phone-home] a"));

  // The tabs stay usable until the list has come.
  at("#tabs button").focus();
  step();
  assert.equal(document.activeElement, at("#tabs button"));
  at("[data-phone-home]").insertAdjacentHTML("beforeend", `<button aria-label="Search">S</button>`);
  at("#tabs").hidden = true;
  step();
  assert.equal(document.activeElement, at("[data-phone-home] button"));
});

test("a reader who moved on keeps their place", (t) => {
  t.mock.method(Element.prototype, "getClientRects", function (this: Element) { return this.closest("[hidden]") ? [] : [{}]; });
  document.body.innerHTML = `<div id="fallback"><a href="/" aria-label="Blast home">B</a></div><main data-phone-home><a href="/" aria-label="Blast home">B</a><input></main>`;
  const at = (selector: string) => document.querySelector<HTMLElement>(selector)!;
  const step = homeHeaderFocus(at("#fallback"), () => [at("main")]);
  at("#fallback a").focus();
  step();
  at("input").focus();
  at("#fallback").hidden = true;
  step();
  assert.equal(document.activeElement, at("input"));
});
