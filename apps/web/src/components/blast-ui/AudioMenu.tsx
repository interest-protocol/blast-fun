"use client";

import { useEffect, useRef, useSyncExternalStore, type RefObject } from "react";
import { SkeletonRegion, SkeletonText } from "./Skeleton.tsx";
import { KitButton } from "./kit/KitButton.tsx";
import { Switch } from "./kit/Switch.tsx";
import styles from "./SoundMixer.module.css";
import { backgroundMusic, backgroundMusicStatus, restoreBackgroundMusic, setBackgroundMusic } from "./background-music.ts";
import { SoundOffIcon } from "./blocks/home/desktop/desktop-icons.tsx";
import { IconButton } from "./kit/IconButton.tsx";
import { SoundIcon } from "./kit/icons.tsx";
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

/** The desktop dock, Profile and Settings share the same music controls. */
export function AudioMenu({ className, shortcut, dock = false, profile }: Readonly<{
  className?: string;
  shortcut?: string;
  dock?: boolean;
  /** A profile menu item unmounts on selection. Return focus to the persistent profile button. */
  profile?: Readonly<{ open: boolean; onOpenChange: (open: boolean) => void; trigger: RefObject<HTMLButtonElement | null> }>;
}>) {
  const music = useSyncExternalStore(backgroundMusic.subscribe, backgroundMusic.getState, backgroundMusic.getInitialState);
  const phone = usePhoneLayout();
  const control = useRef<HTMLButtonElement>(null);
  const speaker = useRef<HTMLButtonElement>(null);
  useEffect(restoreBackgroundMusic, []);
  const on = music === "playing";
  const trigger = <IconButton
    aria-label={`Sound, music ${music}`}
    className={className}
    data-sound-trigger=""
    data-kit=""
    size={dock ? "md" : phone ? "lg" : "sm"}
    title={shortcut ? `Sound (${shortcut})` : "Sound"}
    tone={dock ? "muted" : "plain"}
  >
    {on ? <SoundIcon /> : <SoundOffIcon />}
  </IconButton>;
  const body = <div className={styles.body}>
    <Music control={control} />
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
