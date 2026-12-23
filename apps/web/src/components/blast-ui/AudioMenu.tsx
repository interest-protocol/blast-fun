"use client";

import { useContext, useEffect, useRef, useSyncExternalStore, type RefObject } from "react";
import { useStore } from "zustand";
import { SoundChoice } from "#web/components/blast-feel/feel-sound-pref.ts";
import { useFeel } from "#web/components/blast-feel/FeelProvider.tsx";
import { saveLevels, useSoundLevels } from "#web/components/blast-feel/sound-levels.ts";
import { soundStatus } from "#web/components/blast-feel/sound-status.ts";
import { SkeletonRegion, SkeletonText } from "./Skeleton.tsx";
import { KitButton } from "./kit/KitButton.tsx";
import { Switch } from "./kit/Switch.tsx";
import styles from "./SoundMixer.module.css";
import { backgroundMusic, backgroundMusicStatus, restoreBackgroundMusic, setBackgroundMusic } from "#web/components/blast-feel/background-music.ts";
import { SoundOffIcon } from "./blocks/home/desktop/desktop-icons.tsx";
import { IconButton } from "./kit/IconButton.tsx";
import { SoundIcon } from "./kit/icons.tsx";
import { RangeSlider } from "./kit/RangeSlider.tsx";
import { KitDialogHeader, KitDialogPopup } from "./kit/KitDialog.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup, KitSheetTrigger } from "./kit/KitSheet.tsx";
import { usePhoneLayout } from "./use-shell-prefs.ts";

function Music({ control }: Readonly<{ control: RefObject<HTMLButtonElement | null> }>) {
  const music = useSyncExternalStore(backgroundMusic.subscribe, backgroundMusic.getState, backgroundMusic.getInitialState);
  const action = music === "failed" ? "Retry" : music === "paused" ? "Resume" : music === "blocked" ? "Play" : null;
  const title = <strong>Cozy Vinyl Groove</strong>;
  return <div className={styles.track}>
    <span aria-hidden="true" className={styles.record} data-playing={music === "playing"} />
    <div aria-live="polite" className={styles.song}>
      {action ? (
        <KitButton
          aria-label={action}
          aria-description={backgroundMusicStatus(music) ?? "Cozy Vinyl Groove"}
          className={styles.recover}
          data-background-music-toggle=""
          onClick={() => {
            control.current?.focus({ preventScroll: true });
            setBackgroundMusic(true);
          }}
          title={backgroundMusicStatus(music)}
          variant="text"
        >
          {title}
          <span>{music === "failed" ? "Failed · " : null}<u>{action}</u></span>
        </KitButton>
      ) : <>
        {title}
        {music === "starting" ? (
          <SkeletonRegion inline label="Loading music"><SkeletonText>Lo-fi · On repeat</SkeletonText></SkeletonRegion>
        ) : <span>{music === "playing" ? "Lo-fi · On repeat" : "Lo-fi · 3:08"}</span>}
      </>}
    </div>
    <Switch ref={control} aria-label="Background music" checked={music !== "off"} data-background-music-toggle="" onCheckedChange={setBackgroundMusic} variant="settings" />
  </div>;
}

export type SoundState = Readonly<{ on: boolean; waiting: boolean; label: string }>;

/** What a Sound button shows: whether anything sounds, and whether the browser still holds it for the first click. */
export function useSoundState(): SoundState {
  const music = useSyncExternalStore(backgroundMusic.subscribe, backgroundMusic.getState, backgroundMusic.getInitialState);
  const { soundEnabled } = useFeel();
  const { taps } = useSoundLevels();
  const held = useStore(soundStatus, ({ state }) => state !== "ready");
  useEffect(restoreBackgroundMusic, []);
  // The player itself arrives after the page: until it is there, nothing sounds either.
  const waiting = (held && (soundEnabled || taps)) || music === "blocked";
  if (waiting) return { on: false, waiting, label: "Sound starts with your next click" };
  const on = soundEnabled || taps || music === "playing" || music === "starting";
  return { on, waiting, label: on ? "Sound on" : "Sound off" };
}

export function SoundGlyph({ state }: Readonly<{ state: SoundState }>) {
  return <span className={styles.glyph} data-waiting={state.waiting || undefined}>{state.on ? <SoundIcon /> : <SoundOffIcon />}</span>;
}

function LoadFailed({ when }: Readonly<{ when: boolean }>) {
  return when ? <small role="status">Didn’t load. Your next click retries.</small> : null;
}

function Effects() {
  const { soundEnabled, prepare, preview } = useFeel();
  const choose = useContext(SoundChoice);
  const { volume, taps } = useSoundLevels();
  const failed = useStore(soundStatus, (status) => status.failed);
  // Ready before the press that turns sound on, so that press can start it.
  useEffect(() => void prepare(), [prepare]);
  const moved = useRef(false);
  const hear = () => {
    if (!moved.current) return;
    moved.current = false;
    if (soundEnabled) preview("trades");
    else if (taps) preview("taps");
  };
  return <div className={styles.effects}>
    {/* Each control plays what it changed, so the page's own tap stays out of it. */}
    <label className={styles.row}>
      <span>Trades and alerts<LoadFailed when={failed.includes("trades")} /></span>
      <Switch aria-label="Trades and alerts" checked={soundEnabled} data-feel-sound="" onCheckedChange={(on) => {
        choose(on);
        if (on) preview("trades");
      }} variant="settings" />
    </label>
    <label className={styles.row}>
      <span>Taps and pages<LoadFailed when={failed.includes("taps")} /></span>
      <Switch aria-label="Taps and pages" checked={taps} data-feel-sound="" onCheckedChange={(on) => {
        saveLevels({ taps: on });
        if (on) preview("taps");
      }} variant="settings" />
    </label>
    <div className={styles.row}>
      <span aria-hidden="true">Volume</span>
      <RangeSlider aria-label="Volume" aria-valuetext={`${volume}%`} className={styles.volume} data-feel-sound="" value={volume}
        onChange={(event) => {
          moved.current = true;
          saveLevels({ volume: Number(event.currentTarget.value) });
        }} onPointerUp={hear} onKeyUp={hear} />
    </div>
  </div>;
}

/** The rail, Profile and Settings share the same sound controls. */
export function AudioMenu({ className, profile }: Readonly<{
  className?: string;
  /** A profile menu item unmounts on selection. Return focus to the persistent profile button. */
  profile?: Readonly<{ open: boolean; onOpenChange: (open: boolean) => void; trigger: RefObject<HTMLButtonElement | null> }>;
}>) {
  const sound = useSoundState();
  const phone = usePhoneLayout();
  const control = useRef<HTMLButtonElement>(null);
  const speaker = useRef<HTMLButtonElement>(null);
  const trigger = <IconButton
    aria-label={sound.waiting ? "Sound, starts with your next click" : `Sound, ${sound.on ? "on" : "off"}`}
    className={className}
    data-sound-trigger=""
    data-kit=""
    size={phone ? "lg" : "sm"}
    title="Sound"
    tone="plain"
  >
    <SoundGlyph state={sound} />
  </IconButton>;
  const body = <div className={styles.body}>
    <Music control={control} />
    <Effects />
  </div>;
  // Both popups use Dialog.Root. Keep its trigger and open state through hydration and resizing.
  return <KitSheet open={profile?.open} onOpenChange={profile?.onOpenChange} onOpenChangeComplete={open => {
    // The glass popup starts hidden. Retry focus only if the opening frame missed it.
    const button = control.current;
    if (open && button && !button.closest('[role="dialog"]')?.contains(document.activeElement)) {
      button.focus({ preventScroll: true });
    }
  }}>
    {profile ? null : <KitSheetTrigger ref={speaker} render={trigger} />}
    {phone ? (
      <KitSheetPopup className={styles.panel} initialFocus={control} finalFocus={profile?.trigger ?? speaker}><KitSheetHeader title="Sound" />{body}</KitSheetPopup>
    ) : (
      <KitDialogPopup className={styles.panel} initialFocus={control} finalFocus={profile?.trigger ?? speaker}><KitDialogHeader title="Sound" />{body}</KitDialogPopup>
    )}
  </KitSheet>;
}
