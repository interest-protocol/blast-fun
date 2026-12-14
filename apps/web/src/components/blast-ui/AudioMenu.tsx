"use client";

import { lazy, Suspense, useEffect, useRef, useSyncExternalStore, type RefObject } from "react";
import { useFeelSound } from "#web/components/blast-feel/FeelProvider.tsx";
import { KitButton } from "./kit/KitButton.tsx";
import { Switch } from "./kit/Switch.tsx";
import styles from "./SoundMixer.module.css";
import { backgroundMusic, backgroundMusicStatus, restoreBackgroundMusic, setBackgroundMusic } from "./background-music.ts";
import { SoundOffIcon } from "./blocks/home/desktop/desktop-icons.tsx";
import { IconButton } from "./kit/IconButton.tsx";
import { SoundIcon } from "./kit/icons.tsx";
import { KitDialogHeader, KitDialogPopup } from "./kit/KitDialog.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup, KitSheetTrigger } from "./kit/KitSheet.tsx";
import { SkeletonBox, SkeletonRegion } from "./Skeleton.tsx";
import { usePhoneLayout } from "./use-shell-prefs.ts";

const SoundMixer = lazy(() => import("./SoundMixer.tsx").catch(() => ({
  default: function MissingMixer() {
    return <p role="status">Reload to restore sound effects controls.</p>;
  },
})));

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
        <span>{music === "starting" ? "Loading…" : music === "playing" ? "Lo-fi · On repeat" : "Lo-fi · 3:08"}</span>
      </>}
    </div>
    <Switch ref={control} aria-label="Background music" checked={music !== "off"} data-background-music-toggle="" data-feel-sound="" onCheckedChange={setBackgroundMusic} variant="settings" />
  </div>;
}

function MixerSkeleton() {
  return <SkeletonRegion className={styles.effects} label="Loading sound controls">
    <div className={styles.master}><SkeletonBox className={styles.placeholder} /></div>
    <div className={styles.packs}>
      {Array.from({ length: 6 }, (_, index) => <SkeletonBox className={styles.pack} key={index} />)}
    </div>
    {Array.from({ length: 7 }, (_, index) => (
      <div className={styles.row} key={index}><SkeletonBox className={styles.placeholder} /></div>
    ))}
  </SkeletonRegion>;
}

/** The dock, header and Settings all open the same mixer. No player on first paint. */
export function AudioMenu({ className, enabled, onToggle, shortcut, dock = false, profile }: Readonly<{
  className?: string;
  enabled?: boolean;
  onToggle?: (on: boolean) => void;
  shortcut?: string;
  dock?: boolean;
  /** A profile menu item unmounts on selection. Return focus to the persistent profile button. */
  profile?: Readonly<{ open: boolean; onOpenChange: (open: boolean) => void; trigger: RefObject<HTMLButtonElement | null> }>;
}>) {
  const { soundEnabled, setSoundEnabled } = useFeelSound();
  const music = useSyncExternalStore(backgroundMusic.subscribe, backgroundMusic.getState, backgroundMusic.getInitialState);
  const phone = usePhoneLayout();
  const control = useRef<HTMLButtonElement>(null);
  const speaker = useRef<HTMLButtonElement>(null);
  useEffect(restoreBackgroundMusic, []);
  const effects = enabled ?? soundEnabled;
  const on = effects || music === "playing";
  const trigger = <IconButton
    aria-label={`Sound, effects ${effects ? "on" : "off"}, music ${music}`}
    className={className}
    data-feel-sound=""
    data-kit=""
    size={dock ? "xs" : phone ? "lg" : "sm"}
    title={shortcut ? `Sound · Toggle effects (${shortcut})` : "Sound"}
    tone={dock ? "muted" : "plain"}
  >
    {on ? <SoundIcon /> : <SoundOffIcon />}
  </IconButton>;
  const body = <div className={styles.mixer} data-feel-sound="">
    <Music control={control} />
    <Suspense fallback={<MixerSkeleton />}>
      <SoundMixer enabled={effects} onToggle={onToggle ?? setSoundEnabled} />
    </Suspense>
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
