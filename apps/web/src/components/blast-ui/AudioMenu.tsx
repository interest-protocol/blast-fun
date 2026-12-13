"use client";

import { lazy, Suspense, useEffect, useSyncExternalStore } from "react";
import { useFeelSound } from "#web/components/blast-feel/FeelProvider.tsx";
import { backgroundMusic, restoreBackgroundMusic } from "./background-music.ts";
import { SoundOffIcon } from "./blocks/home/desktop/desktop-icons.tsx";
import { IconButton } from "./kit/IconButton.tsx";
import { SoundIcon } from "./kit/icons.tsx";
import { KitDialog, KitDialogHeader, KitDialogPopup, KitDialogTrigger } from "./kit/KitDialog.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup, KitSheetTrigger } from "./kit/KitSheet.tsx";
import { LoadingIndicator } from "./LoadingIndicator.tsx";
import { usePhoneLayout } from "./use-shell-prefs.ts";

const SoundMixer = lazy(() => import("./SoundMixer.tsx"));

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
  const body = <Suspense fallback={<LoadingIndicator label="Loading sound controls" />}>
    <SoundMixer enabled={effects} onToggle={onToggle ?? setSoundEnabled} />
  </Suspense>;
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
