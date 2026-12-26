"use client";

import { CopyButton, CopyLabel, CopyStatus } from "./CopyButton.tsx";
import { CopyGlyph } from "./kit/CopySign.tsx";
import { LinkIcon } from "./Icons.tsx";

const copied = () => Promise.resolve(true);

/** The quiet copy glyph, the same with a link icon and a hover note naming what it copies, and the labelled chip. */
export function CopyButtonExample() {
  return <div>
    <CopyButton label="Copy wallet address" onCopy={copied} />
    <CopyButton label="Copy link" size="md" icon={<LinkIcon />} tip="Copy link: blast.fun/c/7Qm2xK" onCopy={copied} />
    <CopyButton label="Copy invite code" variant="default" size="sm" onCopy={copied}>Copy</CopyButton>
  </div>;
}

/** The glyph before and after a copy, and the status a screen reader hears. */
export function CopyGlyphExample() {
  return <div>
    <CopyGlyph copied={false} /> <CopyGlyph copied /> <CopyGlyph copied={false} icon={<LinkIcon />} />
    <CopyStatus copied />
  </div>;
}

/** A label that turns to its own success word in place, holding the wider word's width: Share, then "Link copied". */
export function CopyLabelExample() {
  return <div>
    <CopyLabel copied={false} done="Link copied">Share</CopyLabel> <CopyLabel copied done="Link copied">Share</CopyLabel>
  </div>;
}
