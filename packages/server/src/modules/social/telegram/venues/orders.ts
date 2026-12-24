import { getBlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { launchId } from "@interest-protocol/blast-sdk/launchpad";
import { z } from "zod";

import { isSlippageBps, minimumOut } from "@blast/core/lib/bps.ts";
import { launchIdSchema } from "@blast/core/lib/launchpad/launch-id.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { COIN_TYPE } from "@blast/core/lib/sui/ids.ts";
import { parseSpend, suiAmount } from "./aftermath.ts";
import type { Venues } from "./index.ts";

const mainnet = getBlastDeployment("mainnet");
const launchpad = {
  originalPackageId: mainnet.packages.launchpad.originalPackageId,
  launchRegistry: mainnet.sharedObjects.launchpad.launchRegistry,
};
const maxAtoms = (1n << 64n) - 1n;
const atoms = z.bigint().positive().max(maxAtoms);
const atomText = z
  .string()
  .regex(/^[1-9]\d{0,19}$/)
  .transform(BigInt)
  .pipe(atoms);
const tolerance = z.int().refine((value) => isSlippageBps(BigInt(value)));
const venueName = z.enum(["blast", "suipump", "popular", "router"]);
const request = z
  .strictObject({
    venue: venueName,
    coinType: z
      .string()
      .regex(COIN_TYPE)
      .refine((value) => value !== SUI_COIN_TYPE),
    amount: suiAmount,
    slippageBps: tolerance,
    limitFloorAtoms: atomText.optional(),
    launchId: launchIdSchema.optional(),
  })
  .refine((value) => (value.venue === "blast") === (value.launchId !== undefined));

export type OrderQuoteRequest = z.input<typeof request>;

// A spot route says nothing about whether an Aftermath keeper accepts this market.
export function orderCapabilities(venue: OrderQuoteRequest["venue"]) {
  const router = venue === "blast" || venue === "router" ? "quote" : "unverified";
  return { router, dca: "unverified", limit: "unverified" } as const;
}

/** Limit ratio in output atoms per input atom. Never round a fractional minimum down. */
export function limitFloorAtoms(inputAtoms: bigint, outputUnits: bigint, inputUnits: bigint) {
  const numerator = atoms.parse(inputAtoms) * atoms.parse(outputUnits);
  const denominator = atoms.parse(inputUnits);
  return atoms.parse((numerator + denominator - 1n) / denominator);
}

export function protectedMinimumOut(expectedAtoms: bigint, slippageBps: number, floor?: bigint) {
  const minimum = minimumOut(atoms.parse(expectedAtoms), BigInt(tolerance.parse(slippageBps)));
  return floor !== undefined && atoms.parse(floor) > minimum ? floor : minimum;
}

export function createOrderReader(venues: Pick<Venues, "aftermath" | "read">) {
  async function quote(args: OrderQuoteRequest) {
    const {
      venue,
      coinType,
      amount,
      slippageBps,
      limitFloorAtoms: floor,
      launchId: id,
    } = request.parse(args);
    const { input } = parseSpend(amount);
    const unverified = { status: "unverified" } as const;
    if (
      orderCapabilities(venue).router !== "quote" ||
      (id && launchId(launchpad, coinType) !== id)
    ) {
      return unverified;
    }

    try {
      const route = await venues.aftermath(coinType, input);
      if (route.coinType !== coinType || route.input !== input || !route.protocols.length) {
        return unverified;
      }
      // A migrated DEX pool cannot stand in for the named launch. Even a generic
      // router preview must validate any Blast pool it advertises.
      if (id || route.blastPools.length || route.protocols.includes("BlastFun")) {
        const expected = id ?? launchId(launchpad, coinType);
        if (
          route.protocols.length !== 1 ||
          route.protocols[0] !== "BlastFun" ||
          route.blastPools.length !== 1 ||
          route.blastPools[0] !== expected
        ) {
          return unverified;
        }
        const market = await venues.read(expected);
        const fresh = Math.abs(Date.now() - Date.parse(market.asOf)) <= 15_000;
        if (
          market.launchId !== expected ||
          market.coinType !== coinType ||
          market.lifecycle !== "Live" ||
          !fresh
        ) {
          return unverified;
        }
      }
      const output = atomText.parse(route.outputAtoms);
      const minimum = protectedMinimumOut(output, slippageBps, floor);
      return {
        status: "quoted" as const,
        venue,
        coinType,
        input,
        outputAtoms: output.toString(),
        minimumOutAtoms: minimum.toString(),
        slippageBps,
        meetsLimit: output >= minimum,
        protocols: route.protocols,
      };
    } catch {
      return { status: "unavailable" } as const;
    }
  }

  return { quote };
}
