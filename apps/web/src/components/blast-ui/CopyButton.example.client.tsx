"use client";

import { CopyButton, CopyGlyph, CopyStatus } from "./CopyButton.tsx";
import { LinkIcon } from "./Icons.tsx";

const copied = () => Promise.resolve(true);

/** The quiet copy glyph, the same with a link icon and a hover note naming what it copies, and the labelled chip. */
export function CopyButtonExample() {
  return <div>
    <CopyButton label="Copy wallet address" onCopy={copied} />
    <CopyButton label="Copy link" size="md" icon={<LinkIcon />} tip="Copy link: blast.fun/c/7Qm2xK" onCopy={copied} />
    <CopyButton label="Copy invite code" variant="secondary" size="chip" onCopy={copied}>Copy</CopyButton>
  </div>;
}

/** The glyph before and after a copy, and the status a screen reader hears. */
export function CopyGlyphExample() {
  return <div>
    <CopyGlyph copied={false} /> <CopyGlyph copied /> <CopyGlyph copied={false} icon={<LinkIcon />} />
    <CopyStatus copied />
  </div>;
}
