import { z } from "zod";
import { COIN_TYPE, SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import type { MarketDataDependencies } from "@blast/core/modules/read-routing/market-data.ts";
import { ContractViolation, contractValue, countSchema, unsignedAtomicSchema } from "./decimal.ts";
import { parseWalletService, type WalletService } from "./links.ts";
import { parseInfraProvenance } from "./provenance.ts";
import type { RoutedRead } from "./read.ts";
import { readV1, type V1Answer } from "./v1.ts";

/** A historical credit. A recipient's current balance need not be the same coins. */
export type DistributionRecipient = Readonly<{ address: string; amount: bigint }>;
type Balance = Readonly<{ address: string; balance: bigint }>;
/** A listed service is a payee in the proof, outside the ordinary wallet exposure. */
export type DistributionPosition = Balance & Readonly<{ service: WalletService | null }>;
export type DistributionTransfer = Readonly<{
  checkpoint: number; txSlot: number; timestampMs: number; digest: string | null;
  zeroAddressAmount: bigint; recipients: readonly DistributionRecipient[];
}>;
export type DistributionSource = Balance & Readonly<{ transfers: readonly DistributionTransfer[] }>;
export type CoinDistributions = Readonly<{
  coin: string; checkpoint: number; timestampMs: number;
  originalSupply: bigint; liveSupply: bigint | null;
  coverage: Readonly<{
    status: "bounded" | "partial" | "unavailable"; reason: string | null;
    holdersChecked: number; changesPerHolder: number; firstCheckpoint: number | null; lastCheckpoint: number | null;
  }>;
  sources: readonly DistributionSource[];
  /** One balance per distinct recipient, even across senders. Never add overlapping group balances. */
  positions: readonly DistributionPosition[];
}>;

const MAX_TRANSFERS = 32;
const MAX_RECIPIENTS = 512;
const address = z.string().regex(SUI_OBJECT_ID_PATTERN).refine(value => !/^0x0+(?:dead)?$/.test(value));
const atoms = unsignedAtomicSchema.max(20).transform(value => BigInt(value)).pipe(z.bigint().max((1n << 64n) - 1n));
const position = z.strictObject({ address, balance: atoms });
const transfer = z.strictObject({
  checkpoint: countSchema, tx_slot: countSchema.positive(), timestamp_ms: countSchema,
  digest: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/).nullable(),
  zero_address_amount: atoms,
  recipients: z.array(z.strictObject({ address, amount: atoms.refine(value => value > 0n) })).min(5).max(MAX_RECIPIENTS),
});
const response = z.strictObject({
  coin: z.string().regex(COIN_TYPE), checkpoint: countSchema, timestamp_ms: countSchema,
  provenance: z.unknown(), original_supply: atoms, live_supply: atoms.nullable(),
  coverage: z.strictObject({
    status: z.enum(["bounded", "partial", "unavailable"]), reason: z.enum(["history_unavailable", "candidate_limit", "transaction_limit", "result_limit"]).nullable(),
    holders_checked: countSchema.max(200), changes_per_holder: countSchema.max(64),
    first_checkpoint: countSchema.nullable(), last_checkpoint: countSchema.nullable(),
  }),
  sources: z.array(position.extend({ transfers: z.array(transfer).min(1).max(MAX_TRANSFERS) })).max(MAX_TRANSFERS),
  positions: z.array(position.extend({ service: z.unknown().nonoptional() })).max(MAX_RECIPIENTS),
});

/** Reject a whole transfer if a listed service may simply be collecting a fee. */
function checkRecipients(
  credits: readonly DistributionRecipient[],
  sender: string,
  balances: ReadonlyMap<string, DistributionPosition>,
  minimum: bigint,
  wallets: Set<string>,
): void {
  const recipients = new Set<string>();
  const ordinaryCredits = new Map<bigint, number>();
  const serviceCredits = new Set<bigint>();
  for (const recipient of credits) {
    if (recipient.amount < minimum) throw new ContractViolation("amount", "below the minimum distribution credit");
    if (recipient.address === sender || recipients.has(recipient.address) || !balances.has(recipient.address)) {
      throw new ContractViolation("recipients", "must be distinct from sender and each other and have a position");
    }
    if (balances.get(recipient.address)?.service) serviceCredits.add(recipient.amount);
    else ordinaryCredits.set(recipient.amount, (ordinaryCredits.get(recipient.amount) ?? 0) + 1);
    recipients.add(recipient.address);
    wallets.add(recipient.address);
  }
  for (const amount of serviceCredits) {
    if ((ordinaryCredits.get(amount) ?? 0) < 5) {
      throw new ContractViolation("recipients", "service credits must match at least five ordinary recipients");
    }
  }
}

/** A single snapshot of distribution evidence. This read never joins wallets into ownership groups. */
export function parseCoinDistributions(coinType: string, body: unknown): CoinDistributions {
  const answer = contractValue(response, body, "distributions", "invalid distribution evidence");
  const provenance = parseInfraProvenance(answer.provenance);
  if (answer.coin !== coinType) throw new ContractViolation("coin", "must be the requested coin");
  if (answer.checkpoint !== provenance.checkpoint || answer.timestamp_ms !== provenance.timestampMs) {
    throw new ContractViolation("checkpoint", "must match the snapshot provenance");
  }
  const { status, reason, holders_checked: holdersChecked, changes_per_holder: changesPerHolder,
    first_checkpoint: firstCheckpoint, last_checkpoint: lastCheckpoint } = answer.coverage;
  if ((firstCheckpoint === null) !== (lastCheckpoint === null) ||
    (firstCheckpoint !== null && lastCheckpoint !== null && (firstCheckpoint > lastCheckpoint || lastCheckpoint > answer.checkpoint))) {
    throw new ContractViolation("coverage", "invalid sampled checkpoint range");
  }
  if (status === "unavailable") {
    if (reason !== "history_unavailable" || holdersChecked || changesPerHolder || firstCheckpoint !== null ||
      answer.sources.length || answer.positions.length || answer.live_supply !== null) {
      throw new ContractViolation("coverage", "unavailable history cannot report distributions or live supply");
    }
  } else if (answer.live_supply === null || changesPerHolder !== 64 || reason === "history_unavailable" ||
    (status === "bounded") !== (reason === null) || (holdersChecked === 0) !== (firstCheckpoint === null)) {
    throw new ContractViolation("coverage", "inconsistent coverage or supply");
  }

  const positions = answer.positions.map(({ address, balance, service }, index) => ({
    address, balance, service: parseWalletService(service, `positions[${index}].service`),
  }));
  const balances = new Map(positions.map(row => [row.address, row]));
  if (balances.size !== answer.positions.length) throw new ContractViolation("positions", "duplicate wallet");
  const wallets = new Set<string>();
  const senders = new Set<string>();
  const transactions = new Set<string>();
  let credits = 0;
  // The documented dust floor is one millionth of original supply, rounded up.
  const minimum = (answer.original_supply + 999_999n) / 1_000_000n;
  const sources = answer.sources.map(({ address, balance, transfers }): DistributionSource => {
    const overlap = balances.get(address);
    if (senders.has(address) || overlap?.service || (overlap && overlap.balance !== balance)) {
      throw new ContractViolation("sources", "duplicate sender, listed service or inconsistent balance");
    }
    senders.add(address);
    const sends = transfers.map((item, index): DistributionTransfer => {
      const previous = transfers[index - 1];
      if (previous && (item.checkpoint > previous.checkpoint ||
        (item.checkpoint === previous.checkpoint && item.tx_slot > previous.tx_slot))) {
        throw new ContractViolation("transfers", "must be newest first");
      }
      const key = `${item.checkpoint}/${item.tx_slot}`;
      credits += item.recipients.length;
      if (transactions.has(key) || transactions.size >= MAX_TRANSFERS || credits > MAX_RECIPIENTS) {
        throw new ContractViolation("transfers", "duplicate transaction or exceeded the response bounds");
      }
      transactions.add(key);
      if (firstCheckpoint === null || lastCheckpoint === null || item.checkpoint < firstCheckpoint ||
        item.checkpoint > lastCheckpoint || item.timestamp_ms > answer.timestamp_ms) {
        throw new ContractViolation("transfers", "must be inside the sampled history");
      }
      checkRecipients(item.recipients, address, balances, minimum, wallets);
      return { checkpoint: item.checkpoint, txSlot: item.tx_slot, timestampMs: item.timestamp_ms,
        digest: item.digest, zeroAddressAmount: item.zero_address_amount, recipients: item.recipients };
    });
    return { address, balance, transfers: sends };
  });
  if (wallets.size !== balances.size) throw new ContractViolation("positions", "must cover exactly the recipients");
  return {
    coin: coinType, checkpoint: answer.checkpoint, timestampMs: answer.timestamp_ms,
    originalSupply: answer.original_supply, liveSupply: answer.live_supply,
    coverage: { status, reason, holdersChecked, changesPerHolder, firstCheckpoint, lastCheckpoint },
    sources, positions,
  };
}

export function coinDistributionsPath(coinType: string): string {
  if (!COIN_TYPE.test(coinType)) throw new Error("coin_type must be a canonical coin type");
  return `/v1/coins/${coinType}/distributions`;
}

export function readCoinDistributions(coinType: string, dependencies: MarketDataDependencies): Promise<RoutedRead<V1Answer<CoinDistributions>>> {
  return readV1("market", coinDistributionsPath(coinType), body => parseCoinDistributions(coinType, body), dependencies);
}
