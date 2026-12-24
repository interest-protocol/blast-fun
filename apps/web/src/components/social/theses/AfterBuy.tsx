"use client";

import { useEffect, useRef, useState, type FocusEvent } from "react";

import type { ThesisPosted } from "@blast/core/web/contracts/coin-theses.ts";
import { blastModeSwitch } from "#web/components/blast-ui/blocks/home/desktop/blast-mode-switch.ts";
import { FieldBox, FieldBoxInput } from "#web/components/blast-ui/kit/Field.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { pressEnterOnce } from "#web/components/blast-ui/kit/main-action-form.ts";
import { showToast } from "#web/components/blast-ui/show-toast.tsx";
import { hasActiveToast, keepToast } from "#web/components/blast-ui/toast-actions.ts";
import type { AfterBuyProps } from "#web/components/blast-ui/Toasts.tsx";

import { ownTradeCoin } from "../app-home/own-trades.ts";
import { checkThesis, postLabel } from "../post/thesis-check.ts";
import type { ApiResult, SocialApiOptions } from "../social-api.ts";
import { postFailureMessage } from "./post-failure.ts";
import { postThesis } from "./thesis-client.ts";
import { VIEWER_LEFT, useThesisPost, useThesisTurn, useViewerScope } from "./use-theses.ts";
import styles from "./AfterBuy.module.css";

/** One message asks at a time, so the messages of quick buys stay small and out of the way. */
let asking: string | null = null;

/** Takes the one place to ask, unless a message still on the page has it. */
function mayAsk(toastId: string): boolean {
  if (asking !== null && asking !== toastId && hasActiveToast(asking)) return false;
  asking = toastId;
  return true;
}

/**
 * "Why did you buy?" inside the message that confirms a buy, while the viewer may post a thesis. It never takes the
 * focus and closes with the message; the turn is read while the buy is on its way, so the message has its size at once.
 * It asks only the viewer who bought. In Blast mode buys follow each other at every click, so nothing is asked there.
 */
export function AfterBuy({ toastId, confirmed }: AfterBuyProps) {
  const turn = useThesisTurn();
  const viewer = useViewerScope();
  const [buyer] = useState(viewer);
  return confirmed && viewer === buyer ? <WhyBuy key={toastId} mayPost={turn?.open === true} toastId={toastId} /> : null;
}

function WhyBuy({ toastId, mayPost }: Readonly<{ toastId: string; mayPost: boolean }>) {
  const [coinType] = useState(() => {
    const coin = mayPost && !blastModeSwitch.getState().on ? ownTradeCoin(toastId) : null;
    return coin !== null && mayAsk(toastId) ? coin : null;
  });
  useEffect(() => {
    if (coinType === null) return;
    asking = toastId;
    return () => { if (asking === toastId) asking = null; };
  }, [coinType, toastId]);
  return coinType === null ? null : <Question coinType={coinType} mayPost={mayPost} toastId={toastId} />;
}

/** What the message has left once nobody is at the field: as long as any trade's, and longer with words still to send. */
const EMPTY_MS = 10_000;
const DRAFT_MS = 60_000;

/** Sonner would give the focus back to a field that is gone. */
const keepFocusHere = (event: FocusEvent) => event.stopPropagation();

function Question({ coinType, toastId, mayPost }: Readonly<{ coinType: string; toastId: string; mayPost: boolean }>) {
  const form = useRef<HTMLFormElement>(null);
  const [text, setText] = useState("");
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

  if (posted) return <p className={styles.posted} role="status">Your thesis is posted</p>;
  // They posted somewhere else since: nothing more can be sent from here.
  if (!mayPost && !write.isPending) return null;
  return (
    <form className={styles.ask} onKeyDown={pressEnterOnce} onSubmit={(event) => { event.preventDefault(); void submit(); }} ref={form}
      onFocus={(event) => { keepFocusHere(event); keepToast(toastId, Infinity); }}
      onBlur={(event) => { keepFocusHere(event); if (!write.isPending) keepToast(toastId, text ? DRAFT_MS : EMPTY_MS); }}>
      <FieldBox element="div" size="md">
        <FieldBoxInput aria-invalid={problem ? true : undefined} aria-label="Why did you buy?" autoComplete="off" enterKeyHint="send" placeholder="Why did you buy?"
          readOnly={write.isPending} onChange={(event) => setText(event.target.value)} type="text" value={text} />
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
