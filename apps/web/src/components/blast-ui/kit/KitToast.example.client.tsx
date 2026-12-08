"use client";

import { useEffect } from "react";
import { toast } from "sonner";

import { KitToaster, type KitToastContent } from "./KitToast.tsx";
import { kitToast } from "./kit-toast.tsx";

/** Catalog only: mounts the kit toaster and fires one toast that stays, so a frame shows it open. */
export function LiveToast({ content, lg, offset, phoneOffset }: Readonly<{ content: KitToastContent; lg?: boolean; offset?: number; phoneOffset?: number }>) {
  useEffect(() => {
    const id = kitToast(content, { duration: Infinity, lg });
    return () => {
      toast.dismiss(id);
    };
  }, [content, lg]);
  return <KitToaster offset={offset} phoneOffset={phoneOffset} />;
}
