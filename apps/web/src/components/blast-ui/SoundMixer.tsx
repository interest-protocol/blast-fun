"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { mountPageAudio } from "#web/components/blast-feel/feel-mount.ts";
import { useFeel } from "#web/components/blast-feel/FeelProvider.tsx";
import { useTouchAudioDevice } from "#web/components/blast-feel/feel-sound-pref.ts";
import { saveMix, soundMix } from "#web/components/blast-feel/sound-mix.ts";
import { DEFAULT_MIX, enabledInMix, PACKS, type Channel, type Pack } from "#web/components/blast-feel/sound-packs.ts";
import type { FeelSignal } from "#web/components/blast-feel/feel-cues.ts";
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
const WAVES: Record<Pack, readonly number[]> = {
  Classic: [2, 10, 18, 10, 4, 12, 16, 8, 4],
  Velvet: [4, 8, 12, 10, 6, 4, 8, 6, 2],
  Arcade: [4, 4, 12, 12, 4, 20, 20, 8, 8],
  Turbo: [8, 20, 14, 6, 18, 12, 20, 10, 6],
  Anime: [6, 12, 12, 16, 20, 16, 12, 8, 4],
  "8-Bit": [10, 10, 20, 20, 6, 6, 14, 14, 4],
};

function Waveform({ bars }: Readonly<{ bars: readonly number[] }>) {
  const width = bars.length * 5 + 1;
  return <svg aria-hidden="true" viewBox={`0 0 ${width} 24`} stroke="currentColor" strokeLinecap="round" strokeWidth="2.6">
    {bars.map((height, i) => {
      const x = 3 + i * 5;
      return <line key={x} x1={x} x2={x} y1={12 - height / 2} y2={12 + height / 2} />;
    })}
  </svg>;
}

function PlayIcon() {
  return <svg aria-hidden="true" fill="currentColor" viewBox="0 0 16 16" width="16" height="16"><path d="M4 3.2a1 1 0 0 1 1.5-.86l8 4.8a1 1 0 0 1 0 1.72l-8 4.8A1 1 0 0 1 4 12.8Z" /></svg>;
}

export default function SoundMixer({ enabled, onToggle }: Readonly<{ enabled: boolean; onToggle: (on: boolean) => void }>) {
  const { audition, prepareAudio } = useFeel();
  const [preview, setPreview] = useState<Pack | Channel | null>(null);
  const touch = useTouchAudioDevice();
  const mix = useSyncExternalStore(soundMix.subscribe, soundMix.get, () => DEFAULT_MIX);
  useEffect(() => {
    prepareAudio(mountPageAudio);
    const stop = () => audition("Classic", []);
    document.addEventListener("visibilitychange", stop);
    return () => {
      document.removeEventListener("visibilitychange", stop);
      stop();
    };
  }, [audition, prepareAudio]);

  return <div className={styles.effects} data-feel-sound="" data-muted={!enabled}>
    <div className={styles.master}>
      <strong>Sound effects</strong>
      {!enabled && <span>Muted</span>}
      <Switch aria-label="Sound effects" checked={enabled} data-feel-sound="" onCheckedChange={onToggle} variant="settings" />
    </div>
    <div aria-label="Sound set" className={styles.packs} role="group">
      {PACKS.map(pack => <KitButton
        aria-pressed={mix.pack === pack}
        className={styles.pack}
        data-preview={preview === pack}
        key={pack}
        onClick={() => {
          saveMix({ pack });
          audition(pack, DEMO, active => setPreview(active ? pack : null));
        }}
        title={`Select and preview ${pack}`}
        variant="line"
      >
        <Waveform bars={WAVES[pack]} />
        {pack}
      </KitButton>)}
    </div>
    {CHANNELS.map(([channel, label, sounds]) => <div className={styles.row} key={channel}>
      <KitButton
        aria-label={`Preview ${label}`}
        className={styles.play}
        data-preview={preview === channel}
        icon={preview === channel ? <Waveform bars={[9, 18, 6, 15, 10]} /> : <PlayIcon />}
        onClick={() => audition(mix.pack, sounds, active => setPreview(active ? channel : null))}
        size="lg"
        variant="text"
      >
        {label}
      </KitButton>
      <Switch
        aria-label={label}
        checked={enabledInMix(mix, channel, touch)}
        data-feel-sound=""
        onCheckedChange={on => saveMix({ channels: { [channel]: on } })}
        variant="settings"
      />
    </div>)}
  </div>;
}
