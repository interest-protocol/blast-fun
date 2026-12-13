"use client";

import { lazy, Suspense, useEffect, useSyncExternalStore } from "react";
import { useFeelSound } from "#web/components/blast-feel/FeelProvider.tsx";
import { DiagnosticText } from "./DiagnosticText.tsx";
import { KitButton } from "./kit/KitButton.tsx";
import { Switch } from "./kit/Switch.tsx";
import styles from "./SoundMixer.module.css";
import { backgroundMusic, backgroundMusicStatus, restoreBackgroundMusic, setBackgroundMusic } from "./background-music.ts";
import { SoundOffIcon } from "./blocks/home/desktop/desktop-icons.tsx";
import { IconButton } from "./kit/IconButton.tsx";
import { SoundIcon } from "./kit/icons.tsx";
import { KitDialog, KitDialogHeader, KitDialogPopup, KitDialogTrigger } from "./kit/KitDialog.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup, KitSheetTrigger } from "./kit/KitSheet.tsx";
import { LoadingIndicator } from "./LoadingIndicator.tsx";
import { usePhoneLayout } from "./use-shell-prefs.ts";

const SoundMixer = lazy(() => import("./SoundMixer.tsx").catch(() => ({
  default: function MissingMixer() {
    return <p role="status">Reload to restore sound effects controls.</p>;
  },
})));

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

/** The dock, header and Settings all open the same mixer. No player on first paint. */
export function AudioMenu({ className, enabled, onToggle, shortcut, dock = false }: Readonly<{
  className?: string;
  enabled?: boolean;
  onToggle?: (on: boolean) => void;
  shortcut?: string;
  dock?: boolean;
}>) {
  const { soundEnabled, setSoundEnabled } = useFeelSound();
  const music = useSyncExternalStore(backgroundMusic.subscribe, backgroundMusic.getState, backgroundMusic.getInitialState);
  const phone = usePhoneLayout();
  useEffect(restoreBackgroundMusic, []);
  const effects = enabled ?? soundEnabled;
  const on = effects || music === "playing";
  const trigger = <IconButton
    aria-label={dock ? `Sound, ${on ? "on" : "off"}` : "Audio"}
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
    <Music />
    <Suspense fallback={<LoadingIndicator label="Loading sound controls" />}>
      <SoundMixer enabled={effects} onToggle={onToggle ?? setSoundEnabled} />
    </Suspense>
  </div>;
  return phone ? (
    <KitSheet>
      <KitSheetTrigger render={trigger} />
      <KitSheetPopup><KitSheetHeader title="Sound" />{body}</KitSheetPopup>
    </KitSheet>
  ) : (
    <KitDialog>
      <KitDialogTrigger render={trigger} />
      <KitDialogPopup><KitDialogHeader title="Sound" />{body}</KitDialogPopup>
    </KitDialog>
  );
}
