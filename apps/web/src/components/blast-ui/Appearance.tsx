"use client";

import { createContext, useLayoutEffect, useSyncExternalStore, useState, type ReactNode } from "react";
import { KitButton } from "./kit/KitButton.tsx";
import { KitDialog, KitDialogHeader, KitDialogPopup } from "./kit/KitDialog.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup } from "./kit/KitSheet.tsx";
import { applyTheme, useIsDark, usePhoneLayout } from "./use-shell-prefs";
import styles from "./HomeAppearance.module.css";

const choices = [
  ["blast", "Blast"], ["dracula", "Dracula"], ["night-owl", "Night Owl"], ["cobalt2", "Cobalt2"],
  ["tokyo-night", "Tokyo Night"], ["one-dark", "One Dark"], ["monokai", "Monokai"],
  ["solarized-dark", "Solarized Dark"], ["ember", "Ember"], ["daylight", "Daylight"],
] as const;
const steps = [
  ["Choose your colors", "Choose Theme in the dock or profile menu to try a palette."],
  ["Choose your density", "Open Display in your profile or Home settings. Standard shows charts and trade counts. Focus fits more coins on screen."],
  ["Find your coins", "Positions shows coins you hold. Following shows coins from traders you follow. Select both to narrow the list."],
  ["Set Quick Buy", "Sign in and open Quick Buy Settings in your profile. Check the amount, currency and slippage before trading. Buy can request a signature immediately."],
  ["Check your portfolio", "Once signed in, select your balance on desktop or open Portfolio in your profile on mobile."],
] as const;
const key = "blast.home.palette";
type Panel = "theme" | "guide";
export const HomeAppearanceMenu = createContext<((panel: Panel) => void) | null>(null);

function watchPalette(update: () => void) {
  window.addEventListener("storage", update);
  return () => window.removeEventListener("storage", update);
}

function savedPalette() {
  try {
    const saved = localStorage.getItem(key);
    if (saved && choices.some(([id]) => id === saved)) return saved;
  } catch { /* Storage is optional. */ }
  return "blast";
}

export function HomeAppearance({ active, children }: { active: boolean; children: ReactNode }) {
  const dark = useIsDark();
  const saved = useSyncExternalStore(watchPalette, savedPalette, () => null);
  const [override, setPalette] = useState<string | null>(null);
  const palette = override ?? saved;
  const [panel, setPanel] = useState<Panel | null>(null);
  const [step, setStep] = useState(0);
  const current = palette === null ? "boot" : dark ? (palette === "daylight" ? "blast" : palette) : "daylight";
  useLayoutEffect(() => {
    if (!active || current === "boot") return;
    const root = document.querySelector<HTMLElement>("[data-blast-ui]");
    if (!root) return;
    root.dataset.appliedPalette = current;
    return () => { delete root.dataset.appliedPalette; };
  }, [active, current]);
  const choose = (id: string) => {
    setPalette(id);
    try { localStorage.setItem(key, id); } catch { /* Keep the session choice. */ }
    applyTheme(id === "daylight" ? "light" : "dark");
  };
  const phone = usePhoneLayout();
  const title = panel === "guide" ? "Home guide" : "Theme";
  const content = panel === "guide" ? <div className={styles.guide}>
            <div aria-live="polite">
              <small>{step + 1} / {steps.length}</small>
              <h3>{steps[step]![0]}</h3>
              <p>{steps[step]![1]}</p>
            </div>
            <div className={styles.actions}>
              <KitButton variant="text" onClick={() => setPanel(null)}>Skip</KitButton>
              {step > 0 && <KitButton onClick={() => setStep(step - 1)}>Back</KitButton>}
              <KitButton variant="primary" onClick={() => step === steps.length - 1 ? setPanel(null) : setStep(step + 1)}>
                {step === steps.length - 1 ? "Done" : "Next"}
              </KitButton>
            </div>
          </div> : <div className={styles.options}>
            {choices.map(([id, name]) => <KitButton key={id} size="lg" variant={current === id ? "default" : "text"}
              aria-pressed={current === id} onClick={() => choose(id)}>
              <span aria-hidden="true" data-swatch={id} />{name}
            </KitButton>)}
          </div>;
  const modal = { open: panel !== null, onOpenChange: (open: boolean) => { if (!open) setPanel(null); } };
  return <HomeAppearanceMenu value={active ? (next) => { setStep(0); setPanel(next); } : null}>
    {children}
    {active && <>
      <span hidden data-home-palette={current} />
      {phone ? <KitSheet {...modal}>
        <KitSheetPopup><KitSheetHeader title={title} />{content}</KitSheetPopup>
      </KitSheet> : <KitDialog {...modal}>
        <KitDialogPopup solid>
          <KitDialogHeader title={title} />
          {content}
        </KitDialogPopup>
      </KitDialog>}
    </>}
  </HomeAppearanceMenu>;
}
