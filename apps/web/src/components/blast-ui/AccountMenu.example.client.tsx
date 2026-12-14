"use client";

import { useEffect, useRef, useState } from "react";
import { AccountMenu } from "./AccountMenu.tsx";
import { BlastMenuTrigger, useMenuHandle } from "./BlastMenu.tsx";
import { IconButton } from "./kit/IconButton.tsx";
import { nextTheme, type ThemeSetting } from "./prefs.ts";
import type { ShellViewer } from "./shell-viewer.ts";
import { ShellAvatar } from "./ShellAvatar.tsx";
import styles from "./AccountMenuFrame.module.css";

const KAI: ShellViewer = { accountId: "a-kai", callsign: "kaimoreno", displayName: "Kai Moreno", avatarUrl: null, verified: true };
const LONG_NAME = { ...KAI, displayName: "Kai Moreno · The Very Long Display Name", callsign: "kaimorenowithalongname" };

/** Isolate the same detached trigger and menu as the shell. No wallet or session is connected. */
export function AccountMenuFrame({ closed = false, switching = false, longName = false, guest = false }: Readonly<{
  closed?: boolean;
  switching?: boolean;
  longName?: boolean;
  guest?: boolean;
}>) {
  const handle = useMenuHandle<undefined>();
  const frame = useRef<HTMLDivElement>(null);
  const cycleTheme = useRef<() => void>(() => undefined);
  const [action, setAction] = useState("");
  const [theme, setTheme] = useState<ThemeSetting>("dark");
  const viewer = longName ? LONG_NAME : KAI;

  useEffect(() => {
    const root = frame.current?.closest<HTMLElement>("[data-blast-ui]");
    const trigger = frame.current?.querySelector<HTMLButtonElement>("button");
    if (!root || !trigger) return;
    let original = root.dataset.theme;
    let preview: ThemeSetting | undefined;
    function sync() {
      const current = root?.dataset.theme;
      if (current !== preview) original = current;
      setTheme(current === "dark" || current === "light" ? current : "system");
    }
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    cycleTheme.current = () => {
      preview = nextTheme(root.dataset.theme === "light" || root.dataset.theme === "dark" ? root.dataset.theme : "system");
      root.dataset.theme = preview;
    };
    const id = requestAnimationFrame(() => {
      sync();
      if (!closed && trigger.getAttribute("aria-expanded") !== "true") trigger.click();
    });
    return () => {
      cancelAnimationFrame(id);
      observer.disconnect();
      if (preview && root.dataset.theme === preview) {
        if (original) root.dataset.theme = original;
        else delete root.dataset.theme;
      }
    };
  }, [closed]);

  return (
    <div className={styles.frame} ref={frame}>
      <div className={styles.help}>
        <strong>Account menu</strong>
        <span>Press the avatar to toggle. Esc closes.</span>
        <span role="status">{action ? `Selected ${action} · Preview only` : "Demo account · No changes saved"}</span>
      </div>
      <BlastMenuTrigger handle={handle} render={<IconButton aria-label="Account menu" size="lg">{null}</IconButton>}>
        <ShellAvatar size={32} viewer={viewer} />
      </BlastMenuTrigger>
      <AccountMenu
        handle={handle}
        onCycleTheme={() => cycleTheme.current()}
        onFeedback={() => setAction("Send feedback")}
        onInvites={() => setAction("Invites")}
        onLogOut={() => setAction("Log out")}
        onProfile={() => setAction("View profile")}
        onSettings={() => setAction("Settings")}
        onSound={guest ? () => setAction("Sound") : undefined}
        switchingWallet={switching}
        theme={theme}
        viewer={guest ? null : viewer}
      />
    </div>
  );
}
