/**
 * The Feel layer's page-wide listeners, and the only place they are installed
 * (FEEL-LAYER.md §1).
 *
 * The press cue is a property of the whole page, not of a component: on Home
 * alone it answers 134 elements — every link, button, row, tab and card. Asking
 * each of them to opt in would be both impossible to finish and impossible to
 * keep finished, so this is one delegated listener per event, in the capture
 * phase, exactly as the gate does it. The shared listeners replace 134 opt-ins.
 *
 * Every one of them goes through the caller's `FeelScope`, so `FeelProvider`'s
 * effect cleanup is a single `scope.stop()` and `feelActive()` can prove there
 * is nothing left. Nothing here reads or writes the DOM beyond asking the event
 * target what it is, so none of it runs on the server.
 */

import { clipOf, isResult, keyPressSignal, ownSignal, pointerPressSignal, type FeelNode, type FeelSignal } from "./feel-cues.ts";
import { backgroundMusicTime } from "./background-music.ts";
import { documentVisible, FeelGate, type FeelPlayOptions } from "./feel-gate.ts";
import type { FeelEventTarget, FeelScope } from "./feel-scope.ts";
import { followSoundEnabled } from "./feel-sound-pref.ts";
import type { SoundFile } from "./sound-clips.ts";
import { followLevels } from "./sound-levels.ts";
import { browserAudioContext, fetchSound, SoundPlayer, type SoundPlayerDependencies } from "./sound-player.ts";
import { SOUND_OFF, soundStatus } from "./sound-status.ts";
import { followCoin, type CoinSoundSource } from "./coin-sounds.ts";
import { TradeSounds } from "./trade-sound.ts";

/** The slice of a pointer event the press rule needs. */
export type FeelPointerish = Readonly<{ button: number; pointerType?: string; target: unknown }>;
/** The slice of a keyboard event the press rule needs. */
export type FeelKeyish = Readonly<{ key: string; repeat: boolean; target: unknown }>;
/** The slice of a click event the own-cue rule needs. */
export type FeelClickish = Readonly<{ target: unknown }>;

/** Whether an event target can answer the press rule's questions. */
export function isFeelNode(value: unknown): value is FeelNode {
  if (typeof value !== "object" || value === null) return false;
  const node = value as Partial<FeelNode>;
  return typeof node.tagName === "string" && typeof node.matches === "function" && typeof node.closest === "function" && typeof node.getAttribute === "function";
}

export type FeelMountHost = Readonly<{
  /** Where the delegated listeners go: `document` in the app. */
  target: FeelEventTarget;
  scope: FeelScope;
  play: (signal: FeelSignal) => void;
  /**
   * A real gesture happened (a press or a key), reported before the cue it
   * may produce, so the first press of a session can already be heard. The
   * layer refuses every cue until the first one (`feel-gate.ts`).
   */
  gesture?: () => void;
}>;

/**
 * Installs the delegated cue listeners. Returns nothing to undo: the
 * caller's `scope.stop()` is the undo, so there is exactly one teardown path.
 */
export function mountFeelCues(host: FeelMountHost): void {
  const { scope, play } = host;

  // A mouse press answers on the way down.
  scope.on<FeelPointerish>(host.target, "pointerdown", (event) => {
    if (event.pointerType && event.pointerType !== "mouse") return;
    if (event.button !== 0) return;
    host.gesture?.();
    if (!isFeelNode(event.target)) return;
    const signal = pointerPressSignal(event.button, event.target);
    if (signal) play(signal);
  });

  // Touch and pen activate the document on release. A scroll cancels the pointer.
  scope.on<FeelPointerish>(host.target, "pointerup", (event) => {
    if (!event.pointerType || event.pointerType === "mouse" || event.button !== 0) return;
    host.gesture?.();
    if (!isFeelNode(event.target)) return;
    const signal = pointerPressSignal(event.button, event.target);
    if (signal) play(signal);
  });

  // The keyboard reaches the same things. Nothing is prevented and nothing is
  // stopped, so no key is ever swallowed: this only listens.
  scope.on<FeelKeyish>(host.target, "keydown", (event) => {
    host.gesture?.();
    if (!isFeelNode(event.target)) return;
    const signal = keyPressSignal(event.key, event.repeat, event.target);
    if (signal) play(signal);
  });

  // Switches and anything that opens or closes have a cue of their own, read
  // before the page flips the attribute.
  scope.on<FeelClickish>(host.target, "click", (event) => {
    if (!isFeelNode(event.target)) return;
    const signal = ownSignal(event.target);
    if (signal) play(signal);
  });
}

export type FeelAudioHost = Readonly<{
  /** Where the delegated listeners go: `document` in the app. */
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
  /** One cue through the gate: silent while its switch is off, before a gesture, while hidden, or over a cap. */
  play: (signal: FeelSignal, options?: FeelPlayOptions) => void;
  /** Plays the open coin's trades until the returned function runs. */
  follow: (source: CoinSoundSource) => () => void;
  /** Answers a press on the Sound controls: a buy, or a tap, at the volume now set. */
  preview: (file: SoundFile) => void;
  /** Stops following the switches and closes the audio context. The listeners go with the host's scope. */
  dispose: () => void;
}>;

const PREVIEW_LIMIT_MS = 1_500;

/**
 * The provider's whole audio path, mounted once: one player, one gate in front
 * of it, the open coin's trades, and the delegated cue listeners. It follows
 * the switches synchronously. While both are off no audio context is created
 * or resumed and no sound file is downloaded.
 */
export function startFeelAudio(host: FeelAudioHost): FeelAudio {
  const on: Record<SoundFile, boolean> = { trades: false, taps: false };
  const files = () => (["trades", "taps"] as const).filter((file) => on[file]);
  const report = () => {
    if (!player.running) trades.silence();
    const wanted = files();
    soundStatus.setState(wanted.length
      ? { state: player.running ? "ready" : "waiting", loaded: player.loaded, failed: player.failed.filter((file) => on[file]) }
      : SOUND_OFF, true);
  };
  const player = new SoundPlayer({ ...host.player, onState: () => report() });
  const gate = new FeelGate(host.now, host.visible);
  const trades = new TradeSounds({
    get now() { return player.now; },
    play: (clip, options) => player.play(clip, options),
  }, host.music);
  let taps = 0;
  let previews = 0;
  const turn = (file: SoundFile, next: boolean) => {
    if (on[file] === next) return;
    on[file] = next;
    if (!next) player.stop(file);
    if (!files().length) player.rest();
    report();
  };
  const unfollow = [
    followSoundEnabled((enabled) => turn("trades", enabled)),
    followLevels((levels) => {
      player.setVolume(levels.volume);
      turn("taps", levels.taps);
    }),
  ];
  const wake = () => {
    if (files().length && host.visible()) void player.wake(files());
  };
  const play = (signal: FeelSignal, options?: FeelPlayOptions) => {
    // A cue that finds no running sound is dropped: a wallet's answer never plays late.
    if (!on[isResult(signal) ? "trades" : "taps"] || !player.running) return;
    if (gate.refusal(signal, options) !== null) return;
    if (options?.id !== undefined) {
      trades.giveWay(options.id);
      if (trades.played(options.id)) return;
    }
    gate.admit(signal, options);
    if (signal.kind === "tap") taps += 1;
    player.play(clipOf(signal, taps));
  };
  const gesture = () => {
    gate.gesture();
    wake();
  };
  mountFeelCues({ target: host.target, scope: host.scope, gesture, play });
  // The reader pressed something before this chunk arrived: the browser already lets the page play.
  if (host.pressed) gesture();
  return {
    play,
    follow: (source) => followCoin(source, {
      hear: (trade) => {
        // The reader's own trade sounds once, whichever comes first: its toast, or the market when a keeper filled an order.
        if (on.trades && player.running && !gate.sounded(trade.digest)) trades.hear(trade, !host.visible());
      },
      silence: () => trades.silence(),
      moved: () => trades.moved(),
    }),
    preview: (file) => {
      gate.gesture();
      if (!on[file]) return;
      const preview = ++previews;
      const asked = host.now();
      void player.wake([file]).then(() => {
        // The first one waits for its file. One that took too long no longer answers the press.
        const current = preview === previews && host.now() - asked < PREVIEW_LIMIT_MS;
        if (current && on[file] && host.visible()) player.play(file === "trades" ? "buy4" : "tap0");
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
