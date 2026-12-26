"use client";

import Link from "next/link";
import type { KeyboardEvent } from "react";

import { AvatarBall } from "../../../kit/AvatarBall.tsx";
import { FieldInput } from "../../../kit/Field.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { repliesWords, type PostHandlers, type PostReplies } from "./post.ts";
import styles from "./PostRepliesRegion.module.css";

/**
 * An open post's replies (`hp-rp`): the newest few, the reply field with its send button, and the
 * link to every reply. Enter sends, Escape closes the post. The desktop link reads "See all 6
 * replies", the phone's "6 replies".
 */
export function PostRepliesRegion({ id, replies, form, handlers }: Readonly<{
  id: string;
  replies: PostReplies;
  form: "desktop" | "phone";
  handlers: PostHandlers;
}>) {
  const words = repliesWords(replies.count);
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      handlers.onSend?.(id);
    } else if (event.key === "Escape") {
      event.preventDefault();
      handlers.onToggle(id);
    }
  };
  return (
    <div aria-label={words} className="hp-rp" role="region">
      {replies.shown.map((reply) => (
        <div className="hp-r" key={reply.id}>
          <AvatarBall decorative name={reply.who} size="sm" src={reply.avatar} tone={reply.tone} toneKey={reply.toneKey} />
          <div>
            <span><b>{reply.who}</b> <small>{`· ${reply.ago}`}</small></span>
            <span>{reply.text}</span>
          </div>
        </div>
      ))}
      <div className="hp-rf">
        <FieldInput aria-label="Reply to this post" autoComplete="off" className={styles.field} data-form={form}
          placeholder="Add a reply" value={replies.draft} onChange={(event) => handlers.onDraft?.(id, event.currentTarget.value)}
          onKeyDown={onKeyDown} />
        <KitButton aria-disabled={replies.sending || undefined} onClick={() => handlers.onSend?.(id)}>Reply</KitButton>
      </div>
      {replies.count > 0 ? (
        <Link className="hp-all" href={replies.allHref}>{form === "desktop" ? `See all ${words}` : words}</Link>
      ) : null}
    </div>
  );
}
