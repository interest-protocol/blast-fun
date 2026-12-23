/**
 * The page's whole sound path. Every listener goes through the caller's `FeelScope`, so `FeelProvider`'s
 * effect cleanup is a single `scope.stop()` and `feelActive()` can prove there is nothing left.
 */

import { SIGNAL_CLIPS, type FeelSignal } from "./feel-cues.ts";
import { backgroundMusicTime } from "./background-music.ts";
import { documentVisible, FeelGate, type FeelPlayOptions } from "./feel-gate.ts";
import type { FeelEventTarget, FeelScope } from "./feel-scope.ts";
import { followSoundEnabled } from "./feel-sound-pref.ts";
import { followLevels } from "./sound-levels.ts";
import { browserAudioContext, fetchSound, SoundPlayer, type SoundPlayerDependencies } from "./sound-player.ts";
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
  /** Answers a press on the Sound controls with a buy, at the volume now set. */
  preview: () => void;
  /** Stops following the switch and closes the audio context. The listeners go with the host's scope. */
  dispose: () => void;
}>;

const PREVIEW_LIMIT_MS = 1_500;

/**
 * The provider's whole audio path, mounted once: one player, one gate in front
 * of it, the open coin's trades, and the listeners that wake it. It follows the
 * switch synchronously. While it is off no audio context is created or resumed
 * and no sound file is downloaded.
 */
export function startFeelAudio(host: FeelAudioHost): FeelAudio {
  let on = false;
  const report = () => {
    if (!player.running) trades.silence();
    soundStatus.setState(on ? { state: player.running ? "ready" : "waiting", loaded: player.loaded, failed: player.failed } : SOUND_OFF, true);
  };
  const player = new SoundPlayer({ ...host.player, onState: () => report() });
  const gate = new FeelGate(host.now, host.visible);
  const trades = new TradeSounds({
    get now() { return player.now; },
    play: (clip, options) => player.play(clip, options),
  }, host.music);
  let previews = 0;
  const unfollow = [
    followSoundEnabled((enabled) => {
      if (on === enabled) return;
      on = enabled;
      if (!on) {
        player.stop();
        player.rest();
      }
      report();
    }),
    followLevels(({ volume }) => player.setVolume(volume)),
  ];
  const press = () => {
    gate.gesture();
    if (on && host.visible()) void player.wake();
  };
  mountPresses(host.target, host.scope, press);
  // The reader pressed something before this chunk arrived: the browser already lets the page play.
  if (host.pressed) press();
  return {
    play: (signal, options) => {
      // A cue that finds no running sound is dropped: a wallet's answer never plays late.
      if (!on || !player.running || gate.refusal(signal, options) !== null) return;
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
        if (on && player.running && !gate.sounded(trade.digest)) trades.hear(trade, !host.visible());
      },
      silence: () => trades.silence(),
      moved: () => trades.moved(),
    }),
    preview: () => {
      gate.gesture();
      if (!on) return;
      const preview = ++previews;
      const asked = host.now();
      void player.wake().then(() => {
        // The first one waits for its file. One that took too long no longer answers the press.
        const current = preview === previews && host.now() - asked < PREVIEW_LIMIT_MS;
        if (current && on && host.visible()) player.play("buy");
      });
    },
    dispose: () => {
      for (const stop of unfollow) stop();
      player.dispose();
      soundStatus.setState(SOUND_OFF, true);
    },
  };
}

/** Loaded once sound is on, or when the reader opens the Sound controls. */
export function mountPageAudio(scope: FeelScope): FeelAudio {
  return startFeelAudio({
    target: document, scope, now: () => performance.now(), visible: documentVisible, music: backgroundMusicTime,
    pressed: navigator.userActivation?.hasBeenActive === true,
    player: { context: browserAudioContext, load: fetchSound },
  });
}
