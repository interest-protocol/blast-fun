/**
 * The page's whole sound path. Every listener goes through the caller's `FeelScope`, so `FeelProvider`'s
 * effect cleanup is a single `scope.stop()` and `feelActive()` can prove there is nothing left.
 */

import { SIGNAL_CLIPS, type FeelSignal } from "./feel-cues.ts";
import { backgroundMusicTime } from "./background-music.ts";
import { documentVisible, FeelGate, type FeelPlayOptions } from "./feel-gate.ts";
import type { FeelEventTarget, FeelScope } from "./feel-scope.ts";
import { followSoundEnabled, soundEnabledNow } from "./feel-sound-pref.ts";
import { mountNavigationSounds, type NavigationSound } from "./navigation-sound.ts";
import { DROP_GAIN } from "./sound-clips.ts";
import { followLevels, pageSoundsNow, soundLevels } from "./sound-levels.ts";
import { browserAudioContext, fetchSound, SoundPlayer, type Playing, type SoundPlayerDependencies } from "./sound-player.ts";
import { SOUND_OFF, soundStatus } from "./sound-status.ts";
import { followCoin, type CoinSoundSource } from "./coin-sounds.ts";
import { TradeSounds } from "./trade-sound.ts";

/** The slice of a pointer event the press rule needs. */
export type FeelPointerish = Readonly<{ button: number; pointerType?: string }>;

/** Tells `press` about every press and key on the page. They only listen: nothing is prevented or stopped. */
export function mountPresses(target: FeelEventTarget, scope: FeelScope, press: () => void): void {
  const mouse = ({ pointerType }: FeelPointerish) => !pointerType || pointerType === "mouse";
  scope.on<FeelPointerish>(target, "pointerdown", (event) => {
    if (event.button === 0 && mouse(event)) press();
  });
  // Touch and pen activate the document on release. A scroll cancels the pointer.
  scope.on<FeelPointerish>(target, "pointerup", (event) => {
    if (event.button === 0 && !mouse(event)) press();
  });
  scope.on(target, "keydown", press);
}

export type FeelAudioHost = Readonly<{
  /** Where the page's presses are heard: `document` in the app. */
  target: FeelEventTarget;
  /** Where open panels, tabs and the address are read. */
  document: Document;
  scope: FeelScope;
  player: SoundPlayerDependencies;
  now: () => number;
  visible: () => boolean;
  /** The reader has already pressed something on this page. */
  pressed?: boolean;
  /** How far into the track the background music is, or null while it does not play. */
  music: () => number | null;
}>;

export type FeelAudio = Readonly<{
  /** One cue through the gate: silent while sound is off, before a gesture, while hidden, or when it repeats. */
  play: (signal: FeelSignal, options?: FeelPlayOptions) => void;
  /** Plays the open coin's trades until the returned function runs. */
  follow: (source: CoinSoundSource) => () => void;
  /** Another page has arrived. */
  page: () => void;
  /** Answers a press on the Sound controls, at the volume now set: a buy, or a panel opening. */
  preview: (what: SoundPreview) => void;
  /** Stops following the switches and closes the audio context. The listeners go with the host's scope. */
  dispose: () => void;
}>;

/** Two in a row are not always the same recording. */
const TABS = ["tab0", "tab1", "tab2"] as const;

export type SoundPreview = "trades" | "pages";

const PREVIEW_LIMIT_MS = 1_500;
/** The first drop after a reload waits this long for its file; later it is no answer to the press. */
const DROP_LIMIT_MS = 300;

/**
 * The provider's whole audio path, mounted once: one player, one gate in front
 * of it, the open coin's trades, and the listeners that wake it. It follows both
 * switches synchronously. While both are off no audio context is created or
 * resumed and no sound file is downloaded.
 */
export function startFeelAudio(host: FeelAudioHost): FeelAudio {
  let on: Readonly<Record<SoundPreview, boolean>> = { trades: false, pages: false };
  const wanted = () => on.trades || on.pages;
  const report = () => {
    if (!player.running) trades.silence();
    soundStatus.setState(wanted() ? { state: player.running ? "ready" : "waiting", loaded: player.loaded, failed: player.failed } : SOUND_OFF, true);
  };
  const player = new SoundPlayer({ ...host.player, onState: () => report() });
  const gate = new FeelGate(host.now, host.visible);
  const trades = new TradeSounds({
    get now() { return player.now; },
    play: (clip, options) => player.play(clip, options),
  }, host.music);
  let asks = 0;
  let drop: Playing | null = null;
  const turn = () => {
    player.setVolume(soundLevels.get().volume);
    const before = on;
    on = { trades: soundEnabledNow(), pages: pageSoundsNow() };
    if (on.trades === before.trades && on.pages === before.pages) return;
    if (!on.trades) player.stop();
    if (!on.pages) drop?.stop();
    if (!wanted()) player.rest();
    report();
  };
  const unfollow = [followSoundEnabled(turn), followLevels(turn)];
  /** Says it as soon as sound can come out, unless that takes too long or a newer one has asked. */
  const soon = (what: SoundPreview, limitMs: number, say: () => void) => {
    const ask = ++asks;
    const asked = host.now();
    void player.wake().then(() => {
      if (ask === asks && host.now() - asked < limitMs && on[what] && host.visible()) say();
    });
  };
  const navigate = (sound: NavigationSound) => {
    if (!on.pages || !gate.open) return;
    if (!player.running || !player.loaded) return soon("pages", DROP_LIMIT_MS, () => drip(sound));
    drip(sound);
  };
  const drip = (sound: NavigationSound) => {
    // The last thing that moved is the one heard.
    drop?.stop();
    drop = player.play(sound === "tab" ? TABS[Math.floor(Math.random() * TABS.length)]! : sound, { gain: DROP_GAIN });
  };
  const press = () => {
    gate.gesture();
    if (wanted() && host.visible()) void player.wake();
  };
  mountPresses(host.target, host.scope, press);
  const navigation = mountNavigationSounds({ target: host.target, document: host.document, scope: host.scope, now: host.now, on: () => on.pages, play: navigate });
  // The reader pressed something before this chunk arrived: the browser already lets the page play.
  if (host.pressed) press();
  return {
    play: (signal, options) => {
      // A cue that finds no running sound is dropped: a wallet's answer never plays late.
      if (!on.trades || !player.running || gate.refusal(signal, options) !== null) return;
      if (options?.id !== undefined) {
        trades.giveWay(options.id);
        if (trades.played(options.id)) return;
      }
      gate.admit(signal, options);
      player.play(SIGNAL_CLIPS[signal.kind]);
    },
    follow: (source) => followCoin(source, {
      hear: (trade) => {
        // The reader's own trade sounds once, whichever comes first: its toast, or the market when a keeper filled an order.
        if (on.trades && player.running && !gate.sounded(trade.digest)) trades.hear(trade, !host.visible());
      },
      silence: () => trades.silence(),
      moved: () => trades.moved(),
    }),
    page: navigation.page,
    preview: (what) => {
      gate.gesture();
      if (!on[what]) return;
      soon(what, PREVIEW_LIMIT_MS, () => {
        if (what === "pages") drip("open");
        else player.play("buy");
      });
    },
    dispose: () => {
      for (const stop of unfollow) stop();
      navigation.dispose();
      player.dispose();
      soundStatus.setState(SOUND_OFF, true);
    },
  };
}

/** Loaded once sound is on, or when the reader opens the Sound controls. */
export function mountPageAudio(scope: FeelScope): FeelAudio {
  return startFeelAudio({
    target: document, document, scope, now: () => performance.now(), visible: documentVisible, music: backgroundMusicTime,
    pressed: navigator.userActivation?.hasBeenActive === true,
    player: { context: browserAudioContext, load: fetchSound },
  });
}
