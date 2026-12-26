"use client";

import { useEffect, useState, type RefObject } from "react";
import { withCardFonts } from "../../card-export.ts";
import { cardFile } from "../../save-card.ts";

export type MadeCard = Readonly<{ key: string; file: File | null; url: string | null }>;

/** The PNG for the card as shown, drawn again a moment after the line under it changes. */
export function useCardFile(art: RefObject<SVGSVGElement | null>, key: string | null, name: string) {
  const [made, setMade] = useState<MadeCard | null>(null);
  useEffect(() => {
    const node = art.current;
    if (key === null || !node) return;
    let live = true;
    let url: string | null = null;
    const timer = setTimeout(() => {
      void withCardFonts(node).then(copy => cardFile(copy, name)).then(
        file => {
          if (!live) return;
          url = URL.createObjectURL(file);
          setMade({ key, file, url });
        },
        () => { if (live) setMade({ key, file: null, url: null }); });
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [art, key, name]);
  return made?.key === key ? made : null;
}
