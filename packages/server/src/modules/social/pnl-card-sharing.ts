import { validatePnlImage } from "@blast/server/modules/share-images/renderer.ts";
import { createHash } from "node:crypto";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import {
  readSocialBody,
  type SocialRouteKit,
} from "@blast/server/modules/social/route-kit/route.ts";
import {
  cardImageStore,
  type CardImageStore,
} from "@blast/server/modules/mission-control/card-images/store.ts";
import { storedPictureCovered } from "@blast/core/modules/social/coins/covered-pictures.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";
import {
  PNL_CARD_SHARE_ID,
  PNL_CARD_SHARE_MAX_BYTES,
  PNL_CARD_SHARE_PATH,
  PNL_CARD_SHARE_PICTURES,
  pnlCardSharePath,
} from "@blast/core/modules/social/contracts/pnl-card-sharing.ts";

type ShareStore = () => CardImageStore | null;

const configuredStore: ShareStore = () => cardImageStore(runtimeConfig().cardImages.store);

/** As many pictures as a card can carry, and more: each trade on its line has its coin's. */
const PICTURES_MAX = 200;
const PICTURES = /^(?:[a-f0-9]{32}(?:,[a-f0-9]{32})*)?$/;

/** The pictures Blast stores that the page drew on the card (`storedPictureId`). Null from a page that does not say, one opened before this existed. */
function picturesOn(request: Request): string | null {
  const said = new URL(request.url).searchParams.get(PNL_CARD_SHARE_PICTURES);
  if (said !== null && (!PICTURES.test(said) || said.length > PICTURES_MAX * 33)) throw new SocialRouteError("invalid_request");
  return said;
}

/** Publish the exact preview, including custom artwork; no wallet history is uploaded. */
export function createPnlCardShareRoute(
  kit: SocialRouteKit,
  store: ShareStore = configuredStore,
) {
  return kit.route(
    {
      name: `POST ${PNL_CARD_SHARE_PATH}`,
      auth: "account",
      account: "required",
      bucket: "social_pnl_card_publish",
      cache: "private",
    },
    async (context) => {
      if (
        context.request.headers
          .get("content-type")
          ?.split(";", 1)[0]
          ?.trim() !== "image/png"
      ) {
        throw new SocialRouteError("invalid_request");
      }
      const images = store();
      if (!images) throw new SocialRouteError("service_unavailable");
      const pictures = picturesOn(context.request);
      const bytes = await readSocialBody(
        context.request,
        PNL_CARD_SHARE_MAX_BYTES,
      );
      if (!(await validatePnlImage(bytes)))
        throw new SocialRouteError("invalid_request");
      // What was said is part of the name, so nobody can publish the same image again as one without pictures.
      const id = createHash("sha256").update(bytes).update(pictures === null ? "" : `pictures:${pictures}`).digest("hex");
      if (pictures !== null) await images.write(`pnl-cards/${id}.pictures`, Buffer.from(`${pictures}\n`));
      await images.write(`pnl-cards/${id}.png`, Buffer.from(bytes));
      return context.json({
        path: pnlCardSharePath(id, context.account!.callsign),
      });
    },
  );
}

/** `forGood`: no picture Blast stores is on it, so nothing can take it away again and any cache may keep it. */
export type PnlCardShare = Readonly<{ bytes: Buffer; forGood: boolean }>;

/** Only explicitly shared snapshots are public; private profile reads stay private. A card with a covered picture on it is gone for as long as that is covered. */
export async function readPnlCardShare(
  id: string,
  store: ShareStore = configuredStore,
): Promise<PnlCardShare | null> {
  if (!PNL_CARD_SHARE_ID.test(id)) return null;
  const images = store();
  if (!images) throw new SocialRouteError("service_unavailable");
  const [bytes, said] = await Promise.all([images.read(`pnl-cards/${id}.png`), images.read(`pnl-cards/${id}.pictures`)]);
  const pictures = said?.toString("utf8").trim().split(",").filter(Boolean);
  if (!bytes || pictures?.some(storedPictureCovered)) return null;
  return { bytes, forGood: pictures?.length === 0 };
}
