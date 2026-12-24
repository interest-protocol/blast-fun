"use client";

import { useRef, useState, type FocusEvent, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { useStore } from "zustand";

import type { ThesisPosted } from "@blast/core/web/contracts/coin-theses.ts";
import { blastModeSwitch } from "#web/components/blast-ui/blocks/home/desktop/blast-mode-switch.ts";
import { FieldBox, FieldBoxInput } from "#web/components/blast-ui/kit/Field.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { pressEnterOnce } from "#web/components/blast-ui/kit/main-action-form.ts";
import { showToast } from "#web/components/blast-ui/show-toast.tsx";
import { keepToast } from "#web/components/blast-ui/toast-actions.ts";
import { ToastLinkButton, ToastLinks, type AfterBuyProps } from "#web/components/blast-ui/Toasts.tsx";
import { isComposing } from "#web/lib/ime-enter.ts";

import { ownTradeCoin } from "../app-home/own-trades.ts";
import { checkThesis, postLabel } from "../post/thesis-check.ts";
import type { ApiResult, SocialApiOptions } from "../social-api.ts";
import { postFailureMessage } from "./post-failure.ts";
import { postThesis } from "./thesis-client.ts";
import { VIEWER_LEFT, useThesisPost, useThesisTurn, useViewerScope } from "./use-theses.ts";
import styles from "./AfterBuy.module.css";

/** What the message has left once nobody is at the field: as long as any trade's, and longer with words still to send. */
const EMPTY_MS = 10_000;
const DRAFT_MS = 60_000;

/** Sonner would give the focus back to a field that is gone. */
const keepFocusHere = (event: FocusEvent) => event.stopPropagation();

/**
 * "Add thesis" beside the link of the message that confirms a buy, while the viewer who bought may post one. Nobody has
 * to write: only a press on it opens the line, and a message left alone keeps its size and its time. In Blast mode buys
 * follow each other at every click, so nothing is offered there, also not on those messages once the mode is off.
 */
export function AfterBuy({ toastId, confirmed, link }: AfterBuyProps) {
  const mayPost = useThesisTurn()?.open === true;
  const viewer = useViewerScope();
  const [buyer] = useState(viewer);
  const blasting = useStore(blastModeSwitch, (mode) => mode.on);
  const [blasted] = useState(blasting);
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const add = useRef<HTMLButtonElement>(null);
  // The tab forgets a trade's coin after a minute, and a thesis can take longer to write.
  const [coinType, setCoinType] = useState<string | null>(null);
  const known = coinType ?? (confirmed ? ownTradeCoin(toastId) : null);
  if (known !== coinType) setCoinType(known);
  const theirs = coinType !== null && viewer === buyer && !blasted;
  const offered = theirs && mayPost && !blasting && !open;

  function close() {
    flushSync(() => setOpen(false));
    add.current?.focus();
    keepToast(toastId, text ? DRAFT_MS : EMPTY_MS);
  }

  return <>
    {theirs && open ? <ThesisLine coinType={coinType} mayPost={mayPost} onClose={close} onText={setText} text={text} toastId={toastId} /> : null}
    {link || offered ? <ToastLinks>
      {link}
      {offered ? <ToastLinkButton onClick={() => setOpen(true)} ref={add}>Add thesis</ToastLinkButton> : null}
    </ToastLinks> : null}
  </>;
}

/** One line and Post, over the message's links. It takes the focus: the viewer asked for it. */
function ThesisLine({ coinType, toastId, mayPost, text, onText, onClose }: Readonly<{
  coinType: string;
  toastId: string;
  mayPost: boolean;
  text: string;
  onText: (text: string) => void;
  onClose: () => void;
}>) {
  const form = useRef<HTMLFormElement>(null);
  const write = useThesisPost(coinType, postOnceSeen);
  const { text: words, problem } = checkThesis(text);
  const posted = write.data?.status === "ok";

  async function submit() {
    if (!words || write.isPending) return;
    const result = await write.mutateAsync(words);
    if (result.status === "ok") return keepToast(toastId, EMPTY_MS);
    if (result.status === "error" && result.code === VIEWER_LEFT) return;
    showToast(postFailureMessage(result), { tone: "error", id: "thesis-after-buy" });
    if (!form.current?.contains(document.activeElement)) keepToast(toastId, DRAFT_MS);
  }

  function onKeyDown(event: KeyboardEvent<HTMLFormElement>) {
    pressEnterOnce(event);
    if (event.key !== "Escape" || isComposing(event)) return;
    // The line closes, and the sheet or window under the message stays.
    event.preventDefault();
    if (!write.isPending) onClose();
  }

  if (posted) return <p className={styles.posted} role="status">Your thesis is posted</p>;
  // They posted somewhere else since: nothing more can be sent from here.
  if (!mayPost && !write.isPending) return null;
  return (
    <form className={styles.ask} onKeyDown={onKeyDown} onSubmit={(event) => { event.preventDefault(); void submit(); }} ref={form}
      onFocus={(event) => { keepFocusHere(event); keepToast(toastId, Infinity); }}
      onBlur={(event) => { keepFocusHere(event); if (!write.isPending) keepToast(toastId, text ? DRAFT_MS : EMPTY_MS); }}>
      <FieldBox element="div" size="md">
        <FieldBoxInput aria-invalid={problem ? true : undefined} aria-label="Your thesis" autoComplete="off" autoFocus enterKeyHint="send" placeholder="Your thesis"
          readOnly={write.isPending} onChange={(event) => onText(event.target.value)} type="text" value={text} />
      </FieldBox>
      <KitButton aria-disabled={!words || undefined} size="md" status={write.isPending ? "busy" : "idle"} type="submit">{postLabel(problem)}</KitButton>
    </form>
  );
}

/** The server may not have seen the buy yet: it is asked again a few times before that is the answer. */
const ASK_AGAIN_MS = [1_500, 3_000, 6_000] as const;

async function postOnceSeen(options: SocialApiOptions, coinType: string, words: string): Promise<ApiResult<ThesisPosted>> {
  for (const wait of ASK_AGAIN_MS) {
    const result = await postThesis(options, coinType, words);
    if (result.status !== "refused" || (result.code !== "not_eligible" && result.code !== "position_syncing")) return result;
    await new Promise((resolve) => { setTimeout(resolve, wait); });
  }
  return postThesis(options, coinType, words);
}
