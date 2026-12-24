"use client";

import type { Doing, PageContext } from "@blast/core/modules/assistant/contract.ts";
import { ASSISTANT_LIMITS } from "@blast/core/modules/assistant/contract.ts";
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType, type RefObject } from "react";

import { BlastGirlDance } from "#web/components/blast-ui/blocks/home/BlastGirlDance.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { ClockIcon, GlobeIcon, PencilIcon, SearchIcon, WalletIcon } from "#web/components/blast-ui/Icons.tsx";
import { TextArea } from "#web/components/blast-ui/kit/FormFields.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { prefersReducedMotion } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useOpenSignIn } from "#web/components/social/SignInGate.tsx";
import { isEnterSubmit } from "#web/lib/ime-enter.ts";

import { Answer, type AnswerProps } from "./Answer.tsx";
import { answering, type Turn } from "./chat-state.ts";
import styles from "./ChatView.module.css";
import { suiCoinType } from "./trade-wish.ts";
import type { ChatControls } from "./use-chat.ts";
import { useWritten } from "./use-written.ts";
import { canAskAgain, doingWords, failureWords } from "./words.ts";

const DOING_ICONS: Readonly<Record<Doing["what"], ComponentType<{ size?: number }>>> = {
  thinking: ClockIcon, coin: SearchIcon, coins: SearchIcon, data: SearchIcon,
  own: WalletIcon, wallet: WalletIcon, web: GlobeIcon, writing: PencilIcon,
};

/** Whole tens of seconds, as in Telegram: enough to see it is still going. */
function Waited({ since }: Readonly<{ since: number }>) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - since) / 10_000) * 10), 10_000);
    return () => clearInterval(timer);
  }, [since]);
  return seconds ? <span className={styles.waited}>{seconds}s</span> : null;
}

function DoingLine({ doing, since }: Readonly<{ doing: Doing; since: number }>) {
  const Icon = DOING_ICONS[doing.what];
  return <p className={styles.doing}><Icon size={20} /><span role="status">{doingWords(doing)}</span><Waited since={since} /></p>;
}

/** Whether a moment has come. No moment is now. */
function useReached(at = 0): boolean {
  const [reached, setReached] = useState(() => at <= Date.now());
  useEffect(() => {
    if (reached) return;
    const timer = setTimeout(() => setReached(true), at - Date.now());
    return () => clearTimeout(timer);
  }, [at, reached]);
  return reached;
}

function FailureLine({ turn, onAgain }: Readonly<{ turn: Turn & Required<Pick<Turn, "failure">>; onAgain: () => void }>) {
  const signIn = useOpenSignIn();
  const mayAsk = useReached(turn.failure.retryAt);
  return <div className={styles.failure}>
    <p role="alert"><DiagnosticText message={failureWords(turn.failure)} /></p>
    {turn.failure.why === "signIn" ? <KitButton onClick={signIn}>Sign in</KitButton> : null}
    {mayAsk && canAskAgain(turn.failure) ? <KitButton onClick={onAgain}>Try again</KitButton> : null}
  </div>;
}

function TurnView({ turn, latest, here, onSay, onAgain, onTrade }: Readonly<{
  turn: Turn; latest: boolean; here: string | null; onSay: AnswerProps["onSay"]; onAgain: (turn: Turn) => void; onTrade: () => void;
}>) {
  const { parts, writing } = useWritten(turn.parts, turn.state === "stopped");
  const working = turn.state === "answering" || writing;
  return <li className={styles.turn} data-working={working || undefined}>
    <p className={styles.said}><span className="sr">You: </span>{turn.request.text}</p>
    <div aria-busy={working} aria-live="polite" className={styles.answer}>
      <Answer parts={parts} here={here} latest={latest && !working} onSay={onSay} onTrade={onTrade} />
    </div>
    {working ? <DoingLine doing={turn.state === "answering" ? turn.doing : { what: "writing" }} since={turn.askedAt} /> : null}
    {turn.state === "stopped" ? <p className={styles.stopped}>Stopped</p> : null}
    {turn.failure ? <FailureLine turn={{ ...turn, failure: turn.failure }} onAgain={() => onAgain(turn)} /> : null}
  </li>;
}

const FIRST_QUESTIONS = ["What is moving right now?", "How are my coins doing?", "What is the news on Sui?"];
const COIN_QUESTIONS = ["Is this coin safe?", "Who holds this coin?", "What happened to it today?"];

function Welcome({ context, onAsk }: Readonly<{ context: PageContext; onAsk: (text: string) => void }>) {
  const questions = context.coin ? COIN_QUESTIONS : FIRST_QUESTIONS;
  return <div className={styles.welcome}>
    <EmptyState className={styles.hello} illustration={<BlastGirlDance animate={false} />} title="Ask me about any coin" />
    <ul className={styles.questions}>
      {questions.map((question) => <li key={question}><KitButton block onClick={() => onAsk(question)} size="lg" start>{question}</KitButton></li>)}
    </ul>
  </div>;
}

function Composer({ draft, onDraft, field, busy, onSend, onStop }: Readonly<{
  draft: string; onDraft: (text: string) => void; field: RefObject<HTMLTextAreaElement | null>;
  busy: boolean; onSend: (text: string) => void; onStop: () => void;
}>) {
  const text = draft.trim();
  function send() {
    if (busy) return;
    if (text) onSend(text);
    else field.current?.focus();
  }
  return <form className={styles.composer} onSubmit={(event) => { event.preventDefault(); send(); }}>
    <TextArea aria-label="Ask Blast" className={styles.field} enterKeyHint="send" maxLength={ASSISTANT_LIMITS.message} onChange={(event) => onDraft(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (!isEnterSubmit(event) || event.shiftKey) return;
        event.preventDefault();
        send();
      }}
      placeholder={busy ? "Next question" : "Ask anything"} ref={field} resize="none" rows={1} value={draft} />
    <KitButton className={styles.send} onClick={busy ? onStop : undefined} size="lg" type={busy ? "button" : "submit"} variant={text && !busy ? "ink" : "default"}>{busy ? "Stop" : "Send"}</KitButton>
  </form>;
}

type ChatViewProps = Readonly<{
  controls: ChatControls;
  /** The page behind the chat, so "this coin" is the one on screen. */
  context: PageContext;
  draft: string;
  onDraft: (text: string) => void;
  field: RefObject<HTMLTextAreaElement | null>;
  onTrade: () => void;
}>;

/** The questions with their answers, and the field to ask the next one. */
export function ChatView({ controls, context, draft, onDraft, field, onTrade }: ChatViewProps) {
  const { turns } = controls.chat;
  const scroller = useRef<HTMLDivElement>(null);
  const last = turns.at(-1)?.request.turn;
  const shown = useRef(false);

  // A new question goes to the top and its answer grows down from there, so nothing moves while it is read.
  useLayoutEffect(() => {
    const box = scroller.current;
    const turn = box?.querySelector<HTMLElement>("ol > li:last-child");
    if (box && turn) box.scrollTo({ top: turn.offsetTop, behavior: shown.current && !prefersReducedMotion() ? "smooth" : "instant" });
    shown.current = true;
  }, [last]);

  /** The button that asked is often gone now, so the field takes the focus. A phone's keyboard makes room for the answer. */
  function asked() {
    if (window.matchMedia("(pointer: coarse)").matches) field.current?.blur();
    else field.current?.focus();
  }
  function ask(text: string, via?: "choice") {
    controls.ask(text, context, via);
    asked();
  }
  function askAgain(turn: Turn) {
    controls.askAgain(turn);
    asked();
  }

  return <>
    <div className={styles.scroller} ref={scroller}>
      {turns.length ? <ol className={styles.turns}>
        {turns.map((turn) => <TurnView onAgain={askAgain} onSay={ask} onTrade={onTrade} here={context.coin ? suiCoinType(context.coin) : null} key={turn.request.turn} latest={turn.request.turn === last} turn={turn} />)}
      </ol> : <Welcome context={context} onAsk={ask} />}
    </div>
    <Composer busy={answering(controls.chat) !== null} draft={draft} field={field} onDraft={onDraft}
      onSend={(text) => { onDraft(""); ask(text); }} onStop={controls.stop} />
  </>;
}
