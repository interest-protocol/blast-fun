import assert from "node:assert/strict";
import test from "node:test";

import { clipOf, isResult, keyPressSignal, ownSignal, pointerPressSignal, pressableFrom, type FeelNode, type FeelSignal } from "./feel-cues.ts";
import { SOUND_FILES } from "./sound-clips.ts";

/** Which presses answer, and with what. */

/** A stand-in for an element: the selectors it matches, plus its parent. */
type Fake = FeelNode & { parent: Fake | null };

function node(
  selectors: readonly string[],
  options: Readonly<{ tagName?: string; disabled?: boolean; attributes?: Readonly<Record<string, string>>; parent?: Fake | null }> = {},
): Fake {
  const own = new Set(selectors);
  const attributes = options.attributes ?? {};
  const self: Fake = {
    tagName: options.tagName ?? "BUTTON",
    parent: options.parent ?? null,
    matches(list: string) {
      return list.split(",").some((part) => own.has(part.trim()));
    },
    closest(list: string) {
      let at: Fake | null = self;
      while (at) {
        if (at.matches(list)) return at;
        at = at.parent;
      }
      return null;
    },
    getAttribute(name: string) {
      return attributes[name] ?? null;
    },
  };
  if (options.disabled !== undefined) Object.defineProperty(self, "disabled", { value: options.disabled, enumerable: true });
  return self;
}

test("every signal plays a clip that is in its own switch's file, and taps take turns", () => {
  const kinds = ["buy", "sell", "land", "claim", "error", "notification", "graduation", "tap", "navigate", "fire", "open", "close", "expand", "collapse"] as const;
  const signals: readonly FeelSignal[] = [...kinds.map((kind) => ({ kind })), { kind: "tick", level: 9 }, { kind: "toggle", on: true }, { kind: "follow", on: false }];
  for (const signal of signals) assert.ok(clipOf(signal) in SOUND_FILES[isResult(signal) ? "trades" : "taps"].clips, signal.kind);
  assert.deepEqual([0, 1, 2, 3, 4].map((turn) => clipOf({ kind: "tap" }, turn)), ["tap0", "tap1", "tap2", "tap3", "tap0"]);
  assert.notEqual(clipOf({ kind: "buy" }), clipOf({ kind: "sell" }));
});

test("anything you can press answers with one tap; a field, a disabled control and a right button do not", () => {
  const link = node(["a[href]"], { tagName: "A" });
  assert.equal(pointerPressSignal(0, link)?.kind, "tap");
  // Measured: a right-button press on a Blast button produced no cue at all.
  assert.equal(pointerPressSignal(2, link), null);
  assert.equal(pointerPressSignal(1, link), null);

  for (const selector of ['[role="tab"]', '[role="menuitem"]', '[role="option"]', '[role="menuitemradio"]', '[role="button"]', "summary", "[data-act]", "[data-bx]", ".bx-card", "[data-feel-press]"]) {
    assert.equal(pointerPressSignal(0, node([selector]))?.kind, "tap", selector);
  }

  assert.equal(pointerPressSignal(0, node(["button"], { disabled: true })), null, "a disabled control is silent");
  assert.equal(pointerPressSignal(0, node(["input"], { tagName: "INPUT" })), null, "a field is silent");
  assert.equal(pointerPressSignal(0, node([], { tagName: "SPAN" })), null, "plain text is silent");
  assert.equal(pointerPressSignal(0, null), null);
});

test("the press cue finds the pressable ancestor of whatever was hit", () => {
  const button = node(["button"]);
  const icon = node([], { tagName: "SVG", parent: button });
  assert.equal(pressableFrom(icon), button);
});

test("a control with a cue of its own gets no tap on top of it", () => {
  // The gate's OWN list: a switch, anything that opens or closes, follow.
  for (const own of [".switch", '[role="switch"]', "[aria-expanded]", '[data-act="follow"]', "[data-feel-follow]", "[data-feel-own]", "[data-feel-sound]"]) {
    assert.equal(pointerPressSignal(0, node(["button", own])), null, own);
    const inside = node([], { tagName: "SPAN", parent: node(["button", own]) });
    assert.equal(pressableFrom(inside), null, `${own}, from a child`);
  }
});

test("Enter and Space press; a repeat, another key and a field do not", () => {
  const button = node(["button"]);
  assert.equal(keyPressSignal("Enter", false, button)?.kind, "tap");
  assert.equal(keyPressSignal(" ", false, button)?.kind, "tap");
  assert.equal(keyPressSignal("Enter", true, button), null, "a held key does not repeat the cue");
  assert.equal(keyPressSignal("Escape", false, button), null);
  assert.equal(keyPressSignal("a", false, button), null);
  for (const tagName of ["INPUT", "TEXTAREA", "SELECT"]) {
    assert.equal(keyPressSignal("Enter", false, node(["button"], { tagName })), null, tagName);
  }
});

test("a switch's own cue reads the state before the page flips it", () => {
  const on = node(["button", '[role="switch"]'], { attributes: { "aria-checked": "true" } });
  assert.deepEqual(ownSignal(on), { kind: "toggle", on: false }, "a checked switch is about to turn off");
  const off = node(["button", '[role="switch"]'], { attributes: { "aria-checked": "false" } });
  assert.deepEqual(ownSignal(off), { kind: "toggle", on: true });
  const unset = node(["button", '[role="switch"]']);
  assert.deepEqual(ownSignal(unset), { kind: "toggle", on: true });
});

test("the sound switch itself gets no toggle cue: turning it on is its own confirmation", () => {
  const sound = node(["button", '[role="switch"]', "[data-feel-sound]"], { attributes: { "aria-checked": "false" } });
  assert.equal(ownSignal(sound), null);
});

test("anything with aria-expanded glides open or shut", () => {
  const shut = node(["button", "[aria-expanded]"], { attributes: { "aria-expanded": "false" } });
  assert.deepEqual(ownSignal(shut), { kind: "expand" });
  const open = node(["button", "[aria-expanded]"], { attributes: { "aria-expanded": "true" } });
  assert.deepEqual(ownSignal(open), { kind: "collapse" });
  const disabled = node(["button", "[aria-expanded]"], { attributes: { "aria-expanded": "false" }, disabled: true });
  assert.equal(ownSignal(disabled), null);
  assert.equal(ownSignal(node(["button"])), null);
  assert.equal(ownSignal(null), null);
});

test("R3-12: a follow control rises to follow and falls to unfollow, by the state it is about to take; a disabled one is silent", () => {
  const notYet = node(["button", "[data-feel-follow]"], { attributes: { "aria-pressed": "false" } });
  assert.deepEqual(ownSignal(notYet), { kind: "follow", on: true });
  const following = node(["button", "[data-feel-follow]"], { attributes: { "aria-pressed": "true" } });
  assert.deepEqual(ownSignal(following), { kind: "follow", on: false });
  // From the label inside the button, as a real press lands.
  assert.deepEqual(ownSignal(node([], { tagName: "SPAN", parent: following })), { kind: "follow", on: false });
  assert.equal(ownSignal(node(["button", "[data-feel-follow]"], { attributes: { "aria-pressed": "false" }, disabled: true })), null);
  // Its press gets no tap on top: the follow phrase is its whole answer.
  assert.equal(pointerPressSignal(0, notYet), null);
});

test("R3-12-AC-1: each of the ten pressable kinds answers with one tap; a switch, a disclosure and a follow answer with their own", () => {
  const pressable = ["a[href]", "button", "[data-act]", "[data-bx]", '[role="button"]', '[role="tab"]', '[role="option"]', '[role="menuitem"]', '[role="menuitemradio"]', "summary"];
  for (const selector of [...pressable, ".bx-card"]) {
    assert.deepEqual(pointerPressSignal(0, node([selector], { tagName: "DIV" })), { kind: "tap" }, selector);
    assert.deepEqual(keyPressSignal("Enter", false, node([selector], { tagName: "DIV" })), { kind: "tap" }, `${selector}, Enter`);
  }
  const own: readonly [readonly string[], Readonly<Record<string, string>>, unknown][] = [
    [["button", '[role="switch"]'], { "aria-checked": "false" }, { kind: "toggle", on: true }],
    [["button", "[aria-expanded]"], { "aria-expanded": "false" }, { kind: "expand" }],
    [["button", "[data-feel-follow]"], { "aria-pressed": "false" }, { kind: "follow", on: true }],
  ];
  for (const [selectors, attributes, signal] of own) {
    const control = node(selectors, { attributes });
    assert.equal(pointerPressSignal(0, control), null, `${selectors.join(" ")}: no tap`);
    assert.deepEqual(ownSignal(control), signal);
  }
});

test("R3-12-AC-4: a disabled control, a text input, a textarea and a select are silent", () => {
  assert.equal(pointerPressSignal(0, node(["button"], { disabled: true })), null);
  for (const tagName of ["INPUT", "TEXTAREA", "SELECT"]) {
    const field = node([tagName.toLowerCase()], { tagName });
    assert.equal(pointerPressSignal(0, field), null, tagName);
    assert.equal(keyPressSignal(" ", false, field), null, `${tagName}, Space`);
  }
});
