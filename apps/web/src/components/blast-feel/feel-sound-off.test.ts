import assert from "node:assert/strict";
import test from "node:test";

import { SIGNAL_CLIPS, type FeelSignalKind } from "./feel-cues.ts";
import { runHeldRelease } from "./feel-hold-release.ts";
import { startFeelAudio } from "./feel-mount.ts";
import { FeelScope, type FeelEventTarget, type FeelScopeHost } from "./feel-scope.ts";
import { adoptAccountSound, FEEL_SOUND_KEY, motionAllowed, resetSoundEnabledCache, setSoundEnabled, soundChangeMark } from "./feel-sound-pref.ts";
import { SOUND_CLIPS, SOUND_FILE } from "./sound-clips.ts";
import { saveLevels, soundLevels, SOUND_LEVELS_KEY } from "./sound-levels.ts";
import type { SoundPlayerDependencies } from "./sound-player.ts";
import { soundStatus } from "./sound-status.ts";

/**
 * Sound defaults to off. While the switch is off nothing plays, nothing is
 * downloaded and no audio context is created or resumed. Proved over the
 * provider's own audio path (`startFeelAudio`) with a recording audio context.
 */

const EVERY_SIGNAL = Object.keys(SIGNAL_CLIPS) as FeelSignalKind[];

const PRESS = { button: 0 };

const RATE = 1_000;
/** A decoder that puts 25 ms of silence first, as Safari's does. */
const DECODER_DELAY_S = 0.025;

function recorder() {
  const log = { built: 0, resumed: 0, loads: [] as string[], clips: [] as string[], stopped: 0, state: "running", fail: false };
  const names = Object.entries(SOUND_CLIPS).map(([clip, [start, length]]) => ({ clip, start, length }));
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
          const hit = names.find((entry) => entry.length === length && Math.abs(entry.start + DECODER_DELAY_S - offset) < 0.0015);
          log.clips.push(hit?.clip ?? `nothing at ${offset}`);
        },
      }),
      decodeAudioData: async () => {
        const samples = new Float32Array(RATE);
        samples[Math.round((0.1 + DECODER_DELAY_S) * RATE)] = 0.9;
        return { sampleRate: RATE, getChannelData: () => samples };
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
      return new ArrayBuffer(0);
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
  const document = { location: { pathname: "/", origin: "https://blast.fun" }, defaultView: { addEventListener() {}, removeEventListener() {}, MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } } } } as unknown as Document;
  const audio = startFeelAudio({ target: events.target, document, scope, player, music: () => null, now: () => clock.now, visible: () => clock.visible });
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

/** Everything that can ask for a sound, each one its own event (so no cap is what keeps it quiet). */
async function everyCue(rig: ReturnType<typeof page>): Promise<void> {
  const { events, audio, clock } = rig;
  const step = () => {
    clock.now += 1_000;
  };
  audio.page();
  events.emit("pointerdown", PRESS);
  events.emit("keydown", { key: "Enter" });
  for (const kind of EVERY_SIGNAL) {
    step();
    audio.play({ kind });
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

test("a saved opt-in waits for the first press, then plays trades and alerts, and nothing for the press itself", async () => {
  const rig = page({ [FEEL_SOUND_KEY]: "true" });
  assert.equal(soundStatus.getState().state, "waiting");
  assert.deepEqual([rig.log.built, rig.log.loads], [0, []], "a page view alone costs nothing");
  rig.events.emit("pointerdown", PRESS);
  await settle();
  assert.equal(soundStatus.getState().state, "ready");
  assert.deepEqual([rig.log.loads, rig.log.clips], [[SOUND_FILE], []]);
  rig.audio.play({ kind: "buy" }, { id: "0xa" });
  rig.audio.play({ kind: "notification" });
  assert.deepEqual(rig.log.clips, ["buy", "alert"], "clips start after the decoder's own delay");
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
  sold({ coin: "0x1::fluff::FLUFF", digest: "0xa", event: "1:1:1", side: "sell", usd: 250 });
  assert.deepEqual(rig.log.clips, ["sell"]);
  rig.clock.visible = false;
  rig.audio.play({ kind: "sell" }, { id: "0xa" });
  assert.deepEqual([rig.log.clips.length, rig.log.stopped], [1, 0], "in another tab the market's sound stays");
  rig.clock.visible = true;
  rig.audio.play({ kind: "sell" }, { id: "0xa" });
  assert.deepEqual([rig.log.clips.length, rig.log.stopped], [2, 1]);
});

test("a device that had Taps and pages on hears nothing for it, and keeps its volume", async () => {
  const rig = page({ [SOUND_LEVELS_KEY]: '{"volume":40,"taps":true}' });
  await everyCue(rig);
  assert.deepEqual([rig.log.built, rig.log.loads, rig.log.clips, soundLevels.get()], [0, [], [], { volume: 40 }]);
  rig.close();
});

test("Pages and menus goes with Trades and alerts until the reader chooses, and then each is on its own", async () => {
  const rig = page({ [FEEL_SOUND_KEY]: "true" });
  const heard = () => {
    const from = rig.log.clips.length;
    rig.clock.now += 1_000;
    rig.audio.page();
    rig.audio.play({ kind: "notification" });
    return rig.log.clips.slice(from);
  };
  assert.deepEqual(heard(), [], "nothing before the first press");
  rig.events.emit("pointerdown", PRESS);
  await settle();
  assert.deepEqual(heard(), ["page", "alert"]);
  rig.clock.visible = false;
  assert.deepEqual(heard(), [], "nothing in another tab");
  rig.clock.visible = true;
  saveLevels({ pages: false });
  assert.deepEqual(heard(), ["alert"]);
  saveLevels({ pages: true });
  setSoundEnabled(false);
  assert.equal(rig.log.state, "running", "the speaker stays while one of the two is on");
  assert.deepEqual(heard(), ["page"]);
  rig.audio.preview("pages");
  await settle();
  assert.equal(rig.log.clips.at(-1), "open");
  saveLevels({ pages: false });
  assert.equal(rig.log.state, "suspended");
  assert.deepEqual(heard(), []);
  rig.close();
});

test("the first move after a reload waits a moment for its file: only the last one plays, and never late", async () => {
  for (const [late, heard] of [[100, ["page"]], [400, []]] as const) {
    const rig = page({ [FEEL_SOUND_KEY]: "true" });
    rig.events.emit("pointerdown", PRESS);
    rig.audio.page();
    rig.audio.page();
    rig.clock.now += late;
    await settle();
    assert.deepEqual(rig.log.clips, heard);
    rig.close();
  }
});

test("turning Pages and menus off cuts its own sound and leaves the trades", async () => {
  const rig = page({ [FEEL_SOUND_KEY]: "true" });
  rig.events.emit("pointerdown", PRESS);
  await settle();
  rig.audio.play({ kind: "buy" });
  rig.audio.page();
  saveLevels({ pages: false });
  assert.deepEqual([rig.log.clips.at(-1), rig.log.stopped], ["page", 1]);
  rig.close();
});

test("turning it on in the menu plays a buy inside that press; off stops at once, here and from another tab", async () => {
  const rig = page({}, true);
  setSoundEnabled(true);
  rig.audio.preview("trades");
  await settle();
  assert.deepEqual([rig.log.built, rig.log.clips], [1, ["buy"]]);
  setSoundEnabled(false);
  assert.equal(rig.log.state, "suspended", "the speaker is let go");
  await everyCue(rig);
  assert.deepEqual([rig.log.clips.length, rig.log.resumed], [1, 0], "nothing new, and no resume");
  adoptAccountSound(true, soundChangeMark());
  rig.events.emit("pointerup", { ...PRESS, pointerType: "touch" });
  await settle();
  rig.audio.play({ kind: "land" });
  assert.deepEqual([rig.log.clips.at(-1), rig.log.resumed], ["buy", 1]);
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
  assert.deepEqual(soundStatus.getState(), { state: "ready", loaded: false, failed: true });
  rig.log.fail = false;
  rig.events.emit("pointerdown", PRESS);
  await settle();
  assert.deepEqual(soundStatus.getState(), { state: "ready", loaded: true, failed: false });
  assert.equal(rig.log.loads.length, 2);
  rig.close();
});

test("a preview answers its own press: only the last one plays, and none that comes late", async () => {
  const rig = page({ [FEEL_SOUND_KEY]: "true" });
  rig.audio.preview("trades");
  rig.audio.preview("trades");
  await settle();
  assert.deepEqual(rig.log.clips, ["buy"]);
  rig.audio.preview("trades");
  rig.clock.now += 2_000;
  await settle();
  assert.deepEqual(rig.log.clips, ["buy"]);
  rig.close();
});
