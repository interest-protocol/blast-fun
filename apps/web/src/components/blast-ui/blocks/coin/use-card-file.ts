"use client";

import { useEffect, useState, type RefObject } from "react";
import { withCardFonts } from "../../card-export.ts";
import { cardFile } from "../../save-card.ts";

export type MadeCard = Readonly<{ key: string; file: File | null; url: string | null }>;

/** The PNG for the card as shown, drawn again a moment after the line under it changes. Its address works until another
 * picture takes its place, so going back to a card finds the one made for it. */
export function useCardFile(art: RefObject<SVGSVGElement | null>, key: string | null, name: string) {
  const [made, setMade] = useState<MadeCard | null>(null);
  useEffect(() => {
    const node = art.current;
    if (key === null || !node) return;
    let live = true;
    const timer = setTimeout(() => {
      void withCardFonts(node).then(copy => cardFile(copy, name)).then(
        file => {
          if (live) setMade({ key, file, url: URL.createObjectURL(file) });
        },
        () => { if (live) setMade({ key, file: null, url: null }); });
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [art, key, name]);
  const url = made?.url;
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  return made?.key === key ? made : null;
}
