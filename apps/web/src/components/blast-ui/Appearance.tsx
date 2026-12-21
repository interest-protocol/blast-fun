"use client";

import { useLayoutEffect, useRef, useSyncExternalStore, useState, type ReactNode } from "react";
import Image from "next/image";
import { HelmetMark, SunIcon } from "./Icons.tsx";
import { CheckIcon } from "./kit/icons.tsx";
import { LIGHT_HOME_PALETTES } from "./prefs.ts";
import { HomeAppearanceMenu, PaletteName, type Panel } from "./controls.ts";
import { KitButton } from "./kit/KitButton.tsx";
import { KitDialog, KitDialogHeader, KitDialogPopup, KitDialogTitle } from "./kit/KitDialog.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup } from "./kit/KitSheet.tsx";
import { applyTheme, useIsDark, usePhoneLayout, useShellPrefs } from "./use-shell-prefs";
import { bindSpotlight, steps } from "./home-guide.ts";
import guide from "./HomeGuide.module.css";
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
  const content = <PaletteOptions current={current} choose={choose} />;
  const modal = { open: panel === "theme", onOpenChange: (open: boolean) => { if (!open) setPanel(null); } };
  return <HomeAppearanceMenu value={active ? setPanel : null}>
    <PaletteName value={paletteNames.get(current) ?? null}>{children}</PaletteName>
    {active && <>
      <span hidden data-home-palette={current} />
      {panel === "guide" && <HomeGuide close={() => setPanel(null)} />}
      {phone ? <KitSheet {...modal}>
        <KitSheetPopup className={styles.picker}><KitSheetHeader title="Theme" />{content}</KitSheetPopup>
      </KitSheet> : <KitDialog {...modal}>
        <KitDialogPopup solid className={styles.picker}>
          <KitDialogHeader title="Theme" />
          {content}
        </KitDialogPopup>
      </KitDialog>}
    </>}
  </HomeAppearanceMenu>;
}

function HomeGuide({ close }: { close: () => void }) {
  const [index, setIndex] = useState(0);
  const step = steps[index]!;
  const last = index === steps.length - 1;
  const ring = useRef<HTMLDivElement>(null);
  const backdrop = {
    className: guide.backdrop,
    children: <div aria-hidden="true" data-home-spotlight="" ref={ring} className={guide.spotlight} />,
  };
  return <KitDialog open onOpenChange={open => { if (!open) close(); }}>
    <KitDialogPopup solid className={guide.guide} backdrop={backdrop}
      ref={popup => { if (popup && ring.current) return bindSpotlight(popup, ring.current, step.targets); }}>
      <KitDialogTitle hidden>Home guide</KitDialogTitle>
      <div aria-live="polite" aria-atomic="true">
        <small>{index + 1} / {steps.length}</small>
        <h3>{step.title}</h3>
        <p>{step.text}</p>
      </div>
      <div className={guide.actions}>
        {!last && <KitButton variant="text" className={guide.skip} onClick={close}>Skip</KitButton>}
        {index > 0 && <KitButton onClick={() => setIndex(index - 1)}>Back</KitButton>}
        <KitButton variant="primary" className={guide.next} onClick={() => last ? close() : setIndex(index + 1)}>
          {last ? "Done" : "Next"}
        </KitButton>
      </div>
    </KitDialogPopup>
  </KitDialog>;
}
