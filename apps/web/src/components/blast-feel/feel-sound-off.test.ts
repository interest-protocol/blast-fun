import assert from "node:assert/strict";
import test from "node:test";

import type { FeelNode, FeelSignal } from "./feel-cues.ts";
import { runHeldRelease } from "./feel-hold-release.ts";
import { startFeelAudio } from "./feel-mount.ts";
import { FeelScope, type FeelEventTarget, type FeelScopeHost } from "./feel-scope.ts";
import { adoptAccountSound, FEEL_SOUND_KEY, motionAllowed, resetSoundEnabledCache, setSoundEnabled, soundChangeMark } from "./feel-sound-pref.ts";
import { SOUND_FILES } from "./sound-clips.ts";
import { saveLevels, soundLevels, SOUND_LEVELS_KEY } from "./sound-levels.ts";
import type { SoundPlayerDependencies } from "./sound-player.ts";
import { soundStatus } from "./sound-status.ts";

/**
 * Sound defaults to off. While both switches are off nothing plays, nothing is
 * downloaded and no audio context is created or resumed. Proved over the
 * provider's own audio path (`startFeelAudio`) with a recording audio context.
 */

const EVERY_SIGNAL: readonly FeelSignal[] = [
  ...(["buy", "sell", "land", "claim", "error", "notification", "graduation", "tap", "navigate", "fire", "open", "close", "expand", "collapse"] as const).map((kind) => ({ kind })),
  { kind: "tick", level: 5 }, { kind: "toggle", on: true }, { kind: "follow", on: false },
];

const RATE = 1_000;
/** A decoder that puts 25 ms of silence first, as Safari's does. */
const DECODER_DELAY_S = 0.025;

function recorder() {
  const log = { built: 0, resumed: 0, loads: [] as string[], clips: [] as string[], stopped: 0, state: "running", fail: false };
  const names = (["trades", "taps"] as const).flatMap((file) =>
    Object.entries(SOUND_FILES[file].clips).map(([clip, [start, length]]) => ({ file, clip, start, length })));
  const node = () => ({ connect: () => undefined, disconnect: () => undefined });
  const param = () => ({ value: 0, setTargetAtTime: () => undefined });
  const context = () => {
    log.built += 1;
    return {
      currentTime: 0,
      get state() { return log.state; },
      destination: node(),
      createGain: () => ({ ...node(), gain: param() }),
      createDynamicsCompressor: () => ({ ...node(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() }),
      createBufferSource: () => ({
        ...node(), buffer: null as unknown, stop: () => { log.stopped += 1; },
        start(_at: number, offset: number, length: number) {
          const { file } = this.buffer as unknown as { file: string };
          const hit = names.find((entry) => entry.file === file && entry.length === length && Math.abs(entry.start + DECODER_DELAY_S - offset) < 0.0015);
          log.clips.push(hit?.clip ?? `nothing at ${offset}`);
        },
      }),
      decodeAudioData: async (bytes: { file: string }) => {
        const samples = new Float32Array(RATE);
        samples[Math.round((0.1 + DECODER_DELAY_S) * RATE)] = 0.9;
        return { file: bytes.file, sampleRate: RATE, getChannelData: () => samples };
      },
      resume: async () => {
        log.resumed += 1;
        log.state = "running";
      },
      suspend: async () => { log.state = "suspended"; },
      close: async () => undefined,
    } as unknown as AudioContext;
  };
  const player: SoundPlayerDependencies = {
    context,
    load: async (url) => {
      log.loads.push(url);
      if (log.fail) throw new Error("offline");
      return { file: url === SOUND_FILES.taps.url ? "taps" : "trades" } as unknown as ArrayBuffer;
    },
  };
  return { log, player };
}

const settle = () => new Promise<void>((resolve) => { setImmediate(resolve); });

function listening() {
  const listeners: { type: string; callback: EventListenerOrEventListenerObject | null }[] = [];
  const target: FeelEventTarget = {
    addEventListener(type, callback) {
      listeners.push({ type, callback });
    },
    removeEventListener(type, callback) {
      const at = listeners.findIndex((entry) => entry.type === type && entry.callback === callback);
      if (at >= 0) listeners.splice(at, 1);
    },
  };
  const emit = (type: string, event: unknown) => {
    for (const entry of [...listeners]) {
      if (entry.type === type && typeof entry.callback === "function") (entry.callback as unknown as (value: unknown) => void)(event);
    }
  };
  return { target, emit };
}

const NO_TIMERS: FeelScopeHost = {
  setTimeout: () => 0,
  clearTimeout: () => undefined,
  setInterval: () => 0,
  clearInterval: () => undefined,
  requestAnimationFrame: () => 0,
  cancelAnimationFrame: () => undefined,
};

function node(selectors: readonly string[], attributes: Readonly<Record<string, string>> = {}): FeelNode {
  const own = new Set(selectors);
  const self: FeelNode = {
    tagName: "BUTTON",
    matches: (list) => list.split(",").some((part) => own.has(part.trim())),
    closest: (list) => (self.matches(list) ? self : null),
    getAttribute: (name) => attributes[name] ?? null,
  };
  return self;
}

/** A page on a device: `localStorage` holding `stored`, `prefers-reduced-motion` as given, a storage event to fire. */
function page(stored: Readonly<Record<string, string>> = {}, reducedMotion = false, phone = false) {
  const values = new Map(Object.entries(stored));
  const storageListeners = new Set<(event: { key: string | null }) => void>();
  (globalThis as { window?: unknown }).window = {
    localStorage: { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value) },
    addEventListener: (type: string, listener: (event: { key: string | null }) => void) => {
      if (type === "storage") storageListeners.add(listener);
    },
    removeEventListener: (type: string, listener: (event: { key: string | null }) => void) => storageListeners.delete(listener),
    matchMedia: (query: string) => ({ matches: query.includes("pointer") ? phone : reducedMotion }),
  };
  resetSoundEnabledCache();
  soundLevels.forget(false);
  const { log, player } = recorder();
  const events = listening();
  const scope = new FeelScope(NO_TIMERS);
  const clock = { now: 10_000, visible: true };
  const audio = startFeelAudio({ target: events.target, scope, player, music: () => null, now: () => clock.now, visible: () => clock.visible });
  /** Another tab wrote `blast.sound`. */
  const otherTab = (value: boolean) => {
    values.set(FEEL_SOUND_KEY, JSON.stringify(value));
    for (const listener of storageListeners) listener({ key: FEEL_SOUND_KEY });
  };
  const close = () => {
    scope.stop();
    audio.dispose();
  };
  return { log, events, audio, clock, otherTab, close };
}

test.after(() => {
  delete (globalThis as { window?: unknown }).window;
});

/** Everything that can ask for a sound, each one a fresh event (so no cap is what keeps it quiet). */
async function everyCue(rig: ReturnType<typeof page>): Promise<void> {
  const { events, audio, clock } = rig;
  const step = () => {
    clock.now += 1_000;
  };
  // The page-wide listeners: a press, a key, a switch, a disclosure, a follow.
  events.emit("pointerdown", { button: 0, target: node(["button"]) });
  step();
  events.emit("keydown", { key: "Enter", repeat: false, target: node(["button"]) });
  step();
  events.emit("pointerdown", { button: 0, target: node(["button", '[role="switch"]'], { "aria-checked": "false" }) });
  events.emit("click", { target: node(["button", '[role="switch"]'], { "aria-checked": "false" }) });
  events.emit("click", { target: node(["button", "[aria-expanded]"], { "aria-expanded": "false" }) });
  events.emit("click", { target: node(["button", "[data-feel-follow]"], { "aria-pressed": "false" }) });
  // Every signal a surface plays through the provider, plain and as a fresh cue right after a gesture.
  for (const signal of EVERY_SIGNAL) {
    step();
    events.emit("pointerdown", { button: 0, target: null });
    audio.play(signal);
    audio.play(signal, { fresh: true });
  }
  // A held blast's release: refused, committed and failed, as motion allows it here.
  for (const quote of [() => "Sale closed.", () => null]) {
    for (const commit of [async () => undefined, async () => Promise.reject(new Error("x"))]) {
      step();
      await runHeldRelease({
        amountUsd: 50,
        play: (signal) => audio.play(signal),
        motion: motionAllowed(),
        quote,
        landing: () => ({ x: 1, y: 1 }),
        shake: async () => undefined,
        fly: async () => undefined,
        flash: () => undefined,
        commit,
        refused: () => undefined,
      });
    }
  }
}

const PRESS = { button: 0, target: null };

test("a fresh device stays silent and downloads nothing, whatever happens on the page", async () => {
  const never: Readonly<Record<string, string>>[] = [{}, { [FEEL_SOUND_KEY]: "false" }];
  for (const stored of never) {
    const rig = page(stored);
    await everyCue(rig);
    assert.deepEqual([rig.log.built, rig.log.resumed, rig.log.loads, rig.log.clips], [0, 0, [], []]);
    assert.equal(soundStatus.getState().state, "off");
    rig.close();
  }
});

test("a saved opt-in waits for the first press, then plays trades and alerts but no taps", async () => {
  const rig = page({ [FEEL_SOUND_KEY]: "true" });
  assert.equal(soundStatus.getState().state, "waiting");
  assert.deepEqual([rig.log.built, rig.log.loads], [0, []], "a page view alone costs nothing");
  rig.events.emit("pointerdown", { button: 0, target: node(["button"]) });
  await settle();
  assert.equal(soundStatus.getState().state, "ready");
  assert.deepEqual(rig.log.loads, ["/audio/blast-trades.mp3"], "the taps file stays on the server");
  rig.audio.play({ kind: "navigate" });
  rig.audio.play({ kind: "buy" }, { id: "0xa" });
  rig.audio.play({ kind: "notification" });
  assert.deepEqual(rig.log.clips, ["bought", "alert"], "clips start after the decoder's own delay");
  rig.close();
});

test("the reader's own toast takes over from the market's sound still to come, unless it cannot sound here", async (t) => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: { visibilityState: "visible", addEventListener: () => undefined, removeEventListener: () => undefined } });
  const rig = page({ [FEEL_SOUND_KEY]: "true" });
  let sold: Parameters<Parameters<typeof rig.audio.follow>[0]["screen"]>[0] = () => assert.fail("not followed");
  const stop = rig.audio.follow({ screen: (hear) => { sold = hear; return () => undefined; }, hidden: () => () => undefined });
  t.after(() => {
    stop();
    rig.close();
    if (before) Object.defineProperty(globalThis, "document", before);
    else delete (globalThis as { document?: unknown }).document;
  });
  rig.events.emit("pointerdown", PRESS);
  for (let turn = 0; turn < 5; turn += 1) await settle();
  sold({ coin: "0x1::fluff::FLUFF", digest: "0xa", event: "1:1:1", pool: "curve", side: "sell", usd: 250, price: 1 });
  assert.deepEqual(rig.log.clips, ["bigsell"]);
  rig.clock.visible = false;
  rig.audio.play({ kind: "sell" }, { id: "0xa" });
  assert.deepEqual([rig.log.clips.length, rig.log.stopped], [1, 0], "in another tab the market's sound stays");
  rig.clock.visible = true;
  rig.audio.play({ kind: "sell" }, { id: "0xa" });
  assert.deepEqual([rig.log.clips.length, rig.log.stopped], [2, 1]);
});

test("taps play only with their own switch, which leaves trades off", async () => {
  const rig = page({ [SOUND_LEVELS_KEY]: '{"volume":40,"taps":true}' });
  rig.events.emit("pointerdown", PRESS);
  await settle();
  assert.deepEqual(rig.log.loads, ["/audio/blast-taps.mp3"]);
  rig.audio.play({ kind: "buy" });
  rig.audio.play({ kind: "navigate" });
  assert.deepEqual(rig.log.clips, ["nav"]);
  saveLevels({ taps: false });
  rig.audio.play({ kind: "navigate" });
  assert.deepEqual(rig.log.clips, ["nav"]);
  assert.equal(soundLevels.get().volume, 40);
  rig.close();
});

test("turning it on in the menu plays a buy inside that press; off stops at once, here and from another tab", async () => {
  const rig = page({}, true);
  setSoundEnabled(true);
  rig.audio.preview("trades");
  await settle();
  assert.deepEqual([rig.log.built, rig.log.clips], [1, ["buy4"]]);
  setSoundEnabled(false);
  assert.equal(rig.log.state, "suspended", "the speaker is let go");
  await everyCue(rig);
  assert.deepEqual([rig.log.clips.length, rig.log.resumed], [1, 0], "nothing new, and no resume");
  adoptAccountSound(true, soundChangeMark());
  rig.events.emit("pointerup", { pointerType: "touch", button: 0, target: null });
  await settle();
  rig.audio.play({ kind: "land" });
  assert.deepEqual([rig.log.clips.at(-1), rig.log.resumed], ["bought", 1]);
  rig.otherTab(false);
  rig.audio.play({ kind: "sell" });
  assert.equal(rig.log.clips.length, 2);
  rig.close();
});

test("a wallet that takes the speaker drops the sound instead of queueing it", async () => {
  const rig = page({ [FEEL_SOUND_KEY]: "true" });
  rig.events.emit("pointerdown", PRESS);
  await settle();
  rig.log.state = "interrupted";
  rig.audio.play({ kind: "buy" });
  assert.deepEqual(rig.log.clips, []);
  rig.close();
});

test("a failed download is reported and the next press tries again", async () => {
  const rig = page({ [FEEL_SOUND_KEY]: "true" });
  rig.log.fail = true;
  rig.events.emit("pointerdown", PRESS);
  await settle();
  assert.deepEqual(soundStatus.getState(), { state: "ready", loaded: [], failed: ["trades"] });
  rig.log.fail = false;
  rig.events.emit("pointerdown", PRESS);
  await settle();
  assert.deepEqual(soundStatus.getState(), { state: "ready", loaded: ["trades"], failed: [] });
  assert.equal(rig.log.loads.length, 2);
  // A file that fails later leaves the one that plays alone.
  rig.log.fail = true;
  saveLevels({ taps: true });
  rig.events.emit("pointerdown", PRESS);
  await settle();
  assert.deepEqual(soundStatus.getState(), { state: "ready", loaded: ["trades"], failed: ["taps"] });
  rig.close();
});

test("a preview answers its own press: only the last one plays, and none that comes late", async () => {
  const rig = page({ [FEEL_SOUND_KEY]: "true" });
  rig.audio.preview("trades");
  rig.audio.preview("trades");
  await settle();
  assert.deepEqual(rig.log.clips, ["buy4"]);
  rig.audio.preview("trades");
  rig.clock.now += 2_000;
  await settle();
  assert.deepEqual(rig.log.clips, ["buy4"]);
  rig.close();
});
