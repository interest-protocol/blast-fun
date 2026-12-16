"use client";

import { useRef, useState } from "react";
import { avatarSource } from "../../avatar-source.ts";
import { settledImage } from "../../coin-images.ts";
import { FileField } from "../../kit/FormFields.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import styles from "./ProfileCover.module.css";

/** A public, optional image. The editor previews the same crop as the profile. */
export function ProfileCover({ url }: Readonly<{ url: string }>) {
  const [failed, setFailed] = useState<string | null>(null);
  const src = avatarSource(url);
  if (!src || failed === src) return null;
  // Sanitized Blob images and local drafts both bypass the image optimizer.
  // eslint-disable-next-line @next/next/no-img-element
  return <img className={styles.cover} alt="" width={1200} height={240} src={src} referrerPolicy="no-referrer" onError={() => setFailed(src)} ref={(image) => settledImage(image, src, setFailed)} />;
}

export function ProfileCoverEditor({ url, canUpload, disabled, choose, remove }: Readonly<{
  url: string | null;
  canUpload: boolean;
  disabled: boolean;
  choose: (input: HTMLInputElement) => void;
  remove: () => void;
}>) {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <div className={styles.editor}>
      {url ? <ProfileCover key={url} url={url} /> : null}
      <div className={styles.row}>
        <div className={styles.label}><b>Cover</b><span>Public · 1200 × 240</span></div>
        {canUpload ? <>
          <FileField ref={picker} accept="image/png,image/jpeg,image/webp" disabled={disabled} hidden onChange={(event) => choose(event.currentTarget)} />
          <KitButton variant="line" size="sm" disabled={disabled} onClick={() => picker.current?.click()}>{url ? "Replace cover" : "Add cover"}</KitButton>
        </> : null}
        {url ? <KitButton variant="text" size="sm" disabled={disabled} aria-label="Remove cover" onClick={remove}>Remove</KitButton> : null}
      </div>
    </div>
  );
}
