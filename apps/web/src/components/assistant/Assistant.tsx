"use client";

import clsx from "clsx";
import { useRef, useState, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";

import { CloseIcon, HelmetMark, PlusIcon } from "#web/components/blast-ui/Icons.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup } from "#web/components/blast-ui/kit/KitSheet.tsx";
import frame from "#web/components/blast-ui/kit/side-drawer.module.css";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import type { AccessTokenSource } from "#web/components/social/social-fetch.ts";
import { usePublicPathname } from "#web/components/ui-libraries/use-public-pathname.ts";
import { isComposing } from "#web/lib/ime-enter.ts";

import styles from "./Assistant.module.css";
import { ChatView } from "./ChatView.tsx";
import { pageContext } from "./page-context.ts";
import { useChat } from "./use-chat.ts";

const NAME = "Blast Agent";

/** Beside the page, never over all of it: the coin stays in view and its keys keep working. It stays mounted, so closing keeps the place. */
function SidePanel({ open, onClose, newChat, children }: Readonly<{ open: boolean; onClose: () => void; newChat: ReactNode; children: ReactNode }>) {
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  return <aside aria-label={NAME} className={clsx("k-glass-thick", frame.frame, styles.panel)} data-closed={open ? undefined : ""} inert={!open}
    onKeyDown={(event) => {
      if (event.key !== "Escape" || isComposing(event)) return;
      // One Escape closes one thing.
      event.stopPropagation();
      onClose();
    }}>
    <header className={styles.head}>
      <h2 className="k-title">{NAME}</h2>
      {newChat}
      <IconButton aria-label="Close" onClick={onClose}><CloseIcon size={18} /></IconButton>
    </header>
    {opened ? children : null}
  </aside>;
}

function Launcher({ open, onOpen, ref }: Readonly<{ open: boolean; onOpen: () => void; ref: RefObject<HTMLButtonElement | null> }>) {
  return <KitButton aria-expanded={open} className={styles.launcher} icon={<HelmetMark size={18} />} onClick={onOpen} ref={ref} size="lg">Ask Blast</KitButton>;
}

/** The Blast Agent on every page: its button, and the chat it opens. */
export function Assistant({ getAccessToken }: Readonly<{ getAccessToken?: AccessTokenSource }>) {
  const phone = usePhoneLayout();
  const pathname = usePublicPathname();
  const controls = useChat(getAccessToken);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [page, setPage] = useState(pathname);
  const launcher = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);

  // A phone's sheet covers the page it just opened.
  if (page !== pathname) {
    setPage(pathname);
    if (phone) setOpen(false);
  }

  const newChat = controls.chat.turns.length
    ? <KitButton aria-label="New chat" icon={<PlusIcon size={16} />} onClick={() => { controls.clear(); if (!phone) field.current?.focus(); }} size="sm">New</KitButton>
    : undefined;
  const chat = <ChatView controls={controls} context={pageContext(pathname)} draft={draft} field={field} onDraft={setDraft}
    onTrade={() => { if (phone) setOpen(false); }} />;

  return <>
    <Launcher open={open} ref={launcher} onOpen={() => {
      flushSync(() => setOpen(true));
      if (!phone) field.current?.focus();
    }} />
    {phone
      ? <KitSheet onOpenChange={setOpen} open={open}>
        <KitSheetPopup className={styles.sheet}><KitSheetHeader end={newChat} title={NAME} />{chat}</KitSheetPopup>
      </KitSheet>
      : <SidePanel newChat={newChat} open={open} onClose={() => {
        flushSync(() => setOpen(false));
        launcher.current?.focus();
      }}>{chat}</SidePanel>}
  </>;
}
