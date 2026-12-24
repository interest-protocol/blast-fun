"use client";

import { useEffect, useState, type FocusEvent } from "react";
import { useMutation } from "@tanstack/react-query";

import type { ThesisPosted } from "@blast/core/web/contracts/coin-theses.ts";
import { FieldBox, FieldBoxInput } from "#web/components/blast-ui/kit/Field.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { showToast } from "#web/components/blast-ui/show-toast.tsx";
import { holdToast } from "#web/components/blast-ui/toast-actions.ts";
import type { AfterBuyProps } from "#web/components/blast-ui/Toasts.tsx";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { ownTradeCoin } from "../app-home/own-trades.ts";
import { checkThesis, postLabel } from "../post/thesis-check.ts";
import type { ApiResult, SocialApiOptions } from "../social-api.ts";
import { useSocialViewer } from "../SignInGate.tsx";
import { postFailureMessage } from "./post-failure.ts";
import { postThesis } from "./thesis-client.ts";
import { useThesisTurn, useThesisWritten } from "./use-theses.ts";
import styles from "./AfterBuy.module.css";

/** One message asks at a time, so the messages of quick buys stay small and out of the way. */
let asking: string | null = null;

/**
 * "Why did you buy?" inside the message that confirms a buy, while the viewer may post a thesis. It never takes the
 * focus and closes with the message; the turn is read while the buy is on its way, so the message has its size at once.
 */
export function AfterBuy({ toastId, confirmed }: AfterBuyProps) {
  const turn = useThesisTurn();
  return confirmed ? <WhyBuy key={toastId} mayPost={turn?.open === true} toastId={toastId} /> : null;
}

function WhyBuy({ toastId, mayPost }: Readonly<{ toastId: string; mayPost: boolean }>) {
  const [coinType] = useState(() => mayPost && (asking === null || asking === toastId) ? ownTradeCoin(toastId) : null);
  useEffect(() => {
    if (coinType === null) return;
    asking = toastId;
    return () => { if (asking === toastId) asking = null; };
  }, [coinType, toastId]);
  return coinType === null ? null : <Question coinType={coinType} toastId={toastId} />;
}

/** Sonner would give the focus back to a field that is gone. */
const keepFocusHere = (event: FocusEvent) => event.stopPropagation();

function Question({ coinType, toastId }: Readonly<{ coinType: string; toastId: string }>) {
  const { getAccessToken = async () => null } = useSocialViewer();
  const written = useThesisWritten();
  const [text, setText] = useState("");
  const write = useMutation({ mutationFn: (words: string) => postOnceSeen({ getAccessToken }, coinType, words) }, useAppQueryClient());
  const { text: words, problem } = checkThesis(text);
  const posted = write.data?.status === "ok";

  async function submit() {
    if (!words || write.isPending) return;
    const result = await write.mutateAsync(words).catch(() => ({ status: "error" }) as const);
    if (result.status === "ok") written.posted(result.body);
    else {
      if (result.status === "refused" && result.code === "thesis_limit") written.limited();
      showToast(postFailureMessage(result), { tone: "error", id: "thesis-after-buy" });
    }
    holdToast(toastId, result.status !== "ok");
  }

  if (posted) return <p className={styles.posted} role="status">Your thesis is posted</p>;
  return (
    <form className={styles.ask} onSubmit={(event) => { event.preventDefault(); void submit(); }}
      onFocus={(event) => { keepFocusHere(event); holdToast(toastId, true); }}
      onBlur={(event) => { keepFocusHere(event); if (!text && !write.isPending) holdToast(toastId, false); }}>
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
