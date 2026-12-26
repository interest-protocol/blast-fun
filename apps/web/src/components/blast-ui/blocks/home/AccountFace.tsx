"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { cardRingPath, type CardIdentity } from "@blast/core/web/contracts/card-identity.ts";
import type { ReactNode } from "react";

import { Avatar, AvatarPhoto } from "../../Avatar.tsx";
import { SkeletonBox } from "../../Skeleton.tsx";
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
    <span className={styles.frame}>
      <AvatarPhoto
        className={clsx(kitSlots.accountPhoto, styles.photo)}
        key={image}
        onFailed={onFailed}
        placeholder={<SkeletonBox className={styles.placeholder} round />}
        src={image}
      />
    </span>
  );
}
