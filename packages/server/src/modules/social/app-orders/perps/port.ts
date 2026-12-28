import type { ClientWithCoreApi } from "@mysten/sui/client";

import { PresaleRouteError } from "@blast/core/modules/presale/route-kit/errors.ts";
import type { AppPerpVenue } from "@blast/core/modules/social/contracts/app-perps.ts";

import { DOLLAR_ASSETS, type PerpsPort } from "../chains.ts";
import type { SuiGas } from "../sui/gas.ts";
import type { PerpBuild, PerpVenue } from "./actions.ts";

export type PerpVenues = Readonly<Record<AppPerpVenue, PerpVenue>>;
export type PerpsPortDependencies = Readonly<{
  venues: () => PerpVenues;
  client: () => ClientWithCoreApi;
  gas: Pick<SuiGas, "reservePerp">;
}>;

const USDC = DOLLAR_ASSETS.sui;

/** Perps for the order engine: the venue builds, Blast's gas checks and pays. */
export function createPerpsPort({ venues, client, gas }: PerpsPortDependencies): PerpsPort {
  const requestsOf = (name: AppPerpVenue) => {
    const { requests } = venues()[name];
    if (!requests) throw new Error("This venue has no requests.");
    return requests;
  };

  return Object.freeze({
    async build(ask, { orderId, tradeDigest }, signal) {
      const { venue, sender } = ask;
      const step = async (): Promise<PerpBuild | Awaited<ReturnType<ReturnType<typeof requestsOf>["buildReturn"]>>> => {
        if (ask.kind === "perp_trade") return venues()[venue].actions[ask.action]!.build({ sender, orderId, signal }, ask.plan);
        const later = { sender, digest: tradeDigest!, signal };
        return ask.kind === "perp_return" ? requestsOf(venue).buildReturn(later) : requestsOf(venue).buildTakeBack(later);
      };
      const made = await step();
      if ("refused" in made) return made;
      const least = "atoms" in made ? made.atoms : BigInt(ask.minReceiveAtoms);
      try {
        const reserved = await gas.reservePerp({
          sender, kindBytes: await made.transaction.build({ client: client(), onlyTransactionKind: true }), contractsVersion: ask.contractsVersion, signal, venue,
          pay: { assetId: USDC, atoms: BigInt(ask.ownAtoms) }, receive: { assetId: USDC, minAtoms: least, to: sender, promised: true },
        });
        if ("refused" in reserved) return reserved;
        return { ...reserved, payload: { ...reserved.payload, ...("toApprove" in made ? made.toApprove : {}) } };
      } catch (error) {
        // The plan is fixed, so what Sui refuses now was priced in another moment.
        if (error instanceof PresaleRouteError && error.code === "dry_run_failed") return { refused: ask.kind === "perp_trade" ? "price_changed" : "already_gone" };
        throw error;
      }
    },
    isRequest: (name, action) => venues()[name].requests !== undefined && action !== "withdraw",
    takeBackFromMs: (name, digest, signal) => requestsOf(name).takeBackFromMs(digest, signal),
    end: (name, digest, takeBack, signal) => requestsOf(name).end(digest, takeBack, signal),
    async made(name, owner, digest, signal) {
      const [answer, accounts] = await Promise.all([client().core.getTransaction({ digest, include: { effects: true }, signal }), venues()[name].accounts(owner, signal)]);
      const created = new Set(answer.Transaction?.effects?.changedObjects.filter(({ idOperation }) => idOperation === "Created").map(({ objectId }) => objectId));
      return accounts.find(({ accountId, keyId }) => created.has(accountId) && created.has(keyId)) ?? null;
    },
  });
}
