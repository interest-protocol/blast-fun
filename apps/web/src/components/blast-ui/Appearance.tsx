"use client";

import { useLayoutEffect, useSyncExternalStore, useState, type ReactNode } from "react";
import Image from "next/image";
import { HelmetMark, SunIcon } from "./Icons.tsx";
import { CheckIcon } from "./kit/icons.tsx";
import { LIGHT_HOME_PALETTES } from "./prefs.ts";
import { HomeAppearanceMenu, PaletteName, type Panel } from "./controls.ts";
import { KitButton } from "./kit/KitButton.tsx";
import { KitDialog, KitDialogHeader, KitDialogPopup } from "./kit/KitDialog.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup } from "./kit/KitSheet.tsx";
import { applyTheme, useIsDark, usePhoneLayout, useShellPrefs } from "./use-shell-prefs";
import styles from "./HomeAppearance.module.css";

const groups = [
  { title: "Blast", layout: "featured", choices: [
    ["blast", "Blast Original"], ["daylight", "Daylight"],
  ] },
  { title: "Chains", layout: "chains", choices: [
    ["sui", "Sui", "coins/sui.svg"], ["solana", "Solana", "chains/solana.svg"],
    ["ethereum", "Ethereum", "coins/eth.svg"], ["bitcoin", "Bitcoin", "coins/btc.png"],
  ] },
  { title: "Coding classics", layout: "scales", choices: [
    ["dracula", "Dracula"], ["night-owl", "Night Owl"], ["cobalt2", "Cobalt2"],
    ["tokyo-night", "Tokyo Night"], ["one-dark", "One Dark"], ["monokai", "Monokai"],
    ["solarized-dark", "Solarized Dark"], ["ember", "Ember"],
  ] },
] as const;

const paletteNames = new Map<string, string>();
for (const group of groups) {
  for (const [id, name] of group.choices) paletteNames.set(id, name);
}

function PaletteMark({ id, src }: { id: string; src?: string }) {
  if (id === "blast") return <HelmetMark />;
  if (id === "daylight") return <SunIcon />;
  if (src) return <Image alt="" width={28} height={28} src={`/blast-ui/${src}`} unoptimized />;
  return <span className={styles.scale}><i /><i /><i /><i /></span>;
}

function PaletteOptions({ current, choose }: { current: string; choose: (id: string) => void }) {
  const { theme } = useShellPrefs();
  return <div className={styles.options}>
    {groups.map(({ title, layout, choices }) => (
      <section key={title} aria-label={title}>
        <h3>{title}</h3>
        <div className={styles.grid} data-layout={layout}>
          {choices.map(([id, name, src]) => (
            <KitButton key={id} size="lg" variant="text" data-swatch={id}
              aria-pressed={current === id} onClick={() => choose(id)}>
              <span className={styles.mark} aria-hidden="true"><PaletteMark id={id} src={src} /></span>
              {name}
              {current === id && <span className={styles.check}><CheckIcon /></span>}
            </KitButton>
          ))}
        </div>
      </section>
    ))}
    <KitButton variant="text" aria-pressed={theme === "system"}
      onClick={() => theme === "system" ? choose(current) : applyTheme("system")}>
      {theme === "system" && <CheckIcon />} Follow device appearance
    </KitButton>
  </div>;
}

function currentPalette(palette: string | null, dark: boolean) {
  if (palette === null) return "boot";
  if (LIGHT_HOME_PALETTES.includes(palette) === !dark) return palette;
  return dark ? "blast" : "daylight";
}

const steps = [
  ["Choose your colors", "Choose Theme in Home settings or your profile menu to try a palette."],
  ["Choose your density", "Open Display in your profile or Home settings. Standard shows charts and trade counts. Focus fits more coins on screen."],
  ["Find your coins", "Positions shows coins you hold. Following shows coins from traders you follow. Select both to narrow the list."],
  ["Set Quick Buy", "Sign in and open Quick Buy Settings in your profile. Check the amount, currency and slippage before trading. Buy can request a signature immediately."],
  ["Check your portfolio", "Once signed in, select your balance on desktop or open Portfolio in your profile on mobile."],
] as const;
const key = "blast.home.palette";

function watchPalette(update: () => void) {
  window.addEventListener("storage", update);
  return () => window.removeEventListener("storage", update);
}

function savedPalette() {
  try {
    const saved = localStorage.getItem(key);
    if (saved && paletteNames.has(saved)) return saved;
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
  const current = currentPalette(palette, dark);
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
    applyTheme(LIGHT_HOME_PALETTES.includes(id) ? "light" : "dark");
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
          </div> : <PaletteOptions current={current} choose={choose} />;
  const pickerClass = panel === "theme" ? styles.picker : undefined;
  const modal = { open: panel !== null, onOpenChange: (open: boolean) => { if (!open) setPanel(null); } };
  return <HomeAppearanceMenu value={active ? (next) => { setStep(0); setPanel(next); } : null}>
    <PaletteName value={paletteNames.get(current) ?? null}>{children}</PaletteName>
    {active && <>
      <span hidden data-home-palette={current} />
      {phone ? <KitSheet {...modal}>
        <KitSheetPopup className={pickerClass}><KitSheetHeader title={title} />{content}</KitSheetPopup>
      </KitSheet> : <KitDialog {...modal}>
        <KitDialogPopup solid className={pickerClass}>
          <KitDialogHeader title={title} />
          {content}
        </KitDialogPopup>
      </KitDialog>}
    </>}
  </HomeAppearanceMenu>;
}
