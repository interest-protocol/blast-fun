"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useFeel } from "#web/components/blast-feel/FeelProvider.tsx";
import { useTouchAudioDevice } from "#web/components/blast-feel/feel-sound-pref.ts";
import { saveMix, soundMix } from "#web/components/blast-feel/sound-mix.ts";
import { DEFAULT_MIX, enabledInMix, PACKS, type Channel, type Pack } from "#web/components/blast-feel/sound-packs.ts";
import type { FeelSignal } from "#web/components/blast-feel/feel-cues.ts";
import { backgroundMusic, backgroundMusicStatus, setBackgroundMusic } from "./background-music.ts";
import { DiagnosticText } from "./DiagnosticText.tsx";
import { KitButton } from "./kit/KitButton.tsx";
import { Switch } from "./kit/Switch.tsx";
import styles from "./SoundMixer.module.css";

const CHANNELS: readonly [Channel, string, FeelSignal[]][] = [
  ["buy", "My buys", [{ kind: "buy" }]],
  ["sell", "My sells", [{ kind: "sell" }]],
  ["market", "Market trades", [{ kind: "curve-buy" }, { kind: "curve-sell" }]],
  ["click", "Clicks", [{ kind: "tap" }]],
  ["move", "Movement", [{ kind: "navigate" }, { kind: "close" }]],
  ["alerts", "Alerts", [{ kind: "notification" }, { kind: "error" }]],
  ["rewards", "Rewards", [{ kind: "claim" }]],
];
const DEMO: FeelSignal[] = [{ kind: "buy" }, { kind: "sell" }, { kind: "tap" }, { kind: "navigate" }];
const WAVES: Record<Pack, string> = {
  Classic: "M3 11v2m5-6v10m5-14v18m5-14v10m5-7v4m5-8v12m5-14v16m5-12v8m5-6v4",
  Velvet: "M3 10v4m5-6v8m5-10v12m5-11v10m5-8v6m5-5v4m5-6v8m5-7v6m5-4v2",
  Arcade: "M3 10v4m5-4v4m5-8v12m5-12v12m5-8v4m5-12v20m5-20v20m5-14v8m5-8v8",
  Turbo: "M3 8v8m5-14v20m5-17v14m5-10v6m5-12v18m5-15v12m5-16v20m5-15v10m5-8v6",
};

function PlayIcon() {
  return <svg aria-hidden="true" fill="currentColor" viewBox="0 0 16 16" width="16" height="16"><path d="M4 3.2a1 1 0 0 1 1.5-.86l8 4.8a1 1 0 0 1 0 1.72l-8 4.8A1 1 0 0 1 4 12.8Z" /></svg>;
}

function Music() {
  const music = useSyncExternalStore(backgroundMusic.subscribe, backgroundMusic.getState, backgroundMusic.getInitialState);
  const status = backgroundMusicStatus(music);
  const retry = music === "failed" || music === "paused";
  return <div className={styles.track}>
    <span aria-hidden="true" className={styles.record} data-playing={music === "playing"} />
    <div className={styles.song}>
      <strong>Cozy Vinyl Groove</strong>
      <span aria-live="polite">
        {status ? <DiagnosticText message={status} /> : music === "starting" ? "Loading…" : music === "playing" ? "Lo-fi · On repeat" : "Lo-fi · 3:08"}
      </span>
    </div>
    {retry ? <KitButton data-background-music-toggle="" onClick={() => setBackgroundMusic(true)} size="sm">{music === "paused" ? "Resume" : "Retry"}</KitButton> : null}
    <Switch aria-label="Background music" checked={music !== "off"} data-background-music-toggle="" data-feel-sound="" onCheckedChange={setBackgroundMusic} size="sm" />
  </div>;
}

export default function SoundMixer({ enabled, onToggle }: Readonly<{ enabled: boolean; onToggle: (on: boolean) => void }>) {
  const { audition } = useFeel();
  const touch = useTouchAudioDevice();
  const mix = useSyncExternalStore(soundMix.subscribe, soundMix.get, () => DEFAULT_MIX);
  useEffect(() => {
    const stop = () => audition("Classic", []);
    document.addEventListener("visibilitychange", stop);
    return () => {
      document.removeEventListener("visibilitychange", stop);
      stop();
    };
  }, [audition]);

  return <div className={styles.mixer} data-feel-sound="">
    <Music />
    <div className={styles.row}>
      <strong>Sound effects</strong>
      <Switch aria-label="Sound effects" checked={enabled} data-feel-sound="" onCheckedChange={onToggle} size="sm" />
    </div>
    <div aria-label="Sound set" className={styles.packs} role="group">
      {PACKS.map(pack => <KitButton
        aria-pressed={mix.pack === pack}
        className={styles.pack}
        key={pack}
        onClick={() => {
          saveMix({ ...mix, pack });
          audition(pack, DEMO);
        }}
        title={`Select and preview ${pack}`}
        variant="line"
      >
        <svg aria-hidden="true" viewBox="0 0 46 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="2.6"><path d={WAVES[pack]} /></svg>
        {pack}
      </KitButton>)}
    </div>
    <div className={styles.hint}>{enabled ? "Pick a set to hear it. Play any sound below." : "Effects off. You can still preview."}</div>
    {CHANNELS.map(([channel, label, sounds]) => <div className={styles.row} key={channel}>
      <KitButton aria-label={`Preview ${label}`} className={styles.play} icon={<PlayIcon />} onClick={() => audition(mix.pack, sounds)} size="lg" variant="text">{label}</KitButton>
      <Switch
        aria-label={label}
        checked={enabledInMix(mix, channel, touch)}
        data-feel-sound=""
        onCheckedChange={on => saveMix({ ...mix, channels: { ...mix.channels, [channel]: on } })}
        size="sm"
      />
    </div>)}
  </div>;
}
