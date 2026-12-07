"use client";

import { cardRingPath, type CardIdentity } from "@blast/core/web/contracts/card-identity.ts";
import type { ReactNode } from "react";

import { Avatar } from "../../Avatar.tsx";
import { useAvatarImage } from "../../use-avatar-image.ts";
import styles from "./AccountFace.module.css";

export type AccountFaceCard = Readonly<{ accountId: string; edition: CardIdentity["edition"] }>;

type FaceProps = Readonly<{ src: string | null | undefined; children: ReactNode }>;

/** The viewer's face inside a Home account control. Only an owned card adds a ring. */
export function AccountFace({ src, card, size, children }: FaceProps & Readonly<{ card?: AccountFaceCard; size: number }>) {
  return card ? (
    <Avatar accountId={card.accountId} avatarUrl={src ?? null} relaxedCrop size={size}
      ring={{ edition: card.edition, source: cardRingPath(card.edition) }} />
  ) : (
    <PhotoFace src={src}>{children}</PhotoFace>
  );
}

function PhotoFace({ src, children }: FaceProps) {
  const { image, onFailed } = useAvatarImage(src);
  if (!image) return children;
  return (
    // A reader's picture is on any host their identity provider uses; the ball sizes it.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      alt=""
      className={`acc-face ${styles.photo}`}
      decoding="async"
      key={image}
      onError={onFailed}
      ref={(element) => { if (element?.complete && element.naturalWidth === 0) onFailed(); }}
      referrerPolicy="no-referrer"
      src={image}
    />
  );
}
