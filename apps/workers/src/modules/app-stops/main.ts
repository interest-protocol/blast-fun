// The process that runs the app's stop losses and take profits at Aftermath (`start.sh app-stops`). It needs its own key,
// and in production every release check: without one of them it signs nothing. Of two, one works and the other waits.

import type { Pool } from "pg";
import type { SuiGrpcClient } from "@mysten/sui/grpc";

import { errorLabel } from "@blast/core/lib/metrics.ts";
import { createAftermathChain } from "@blast/core/modules/perps/aftermath/chain.ts";
import { runStopTransaction, type StopRun } from "@blast/core/modules/perps/aftermath/run-stop.ts";

import { budgetSenderBalanceGas, chainIdentifier, readSenderBalanceGas, type SenderBalanceGas } from "../worker-runtime/address-balance.ts";
import { attemptOnce } from "../worker-runtime/attempt.ts";
import { runWorker } from "../worker-runtime/bootstrap.ts";
import { trustedUrlSetting, workerConfigFromEnvironment, type WorkerConfig } from "../worker-runtime/config.ts";
import { leases } from "../worker-runtime/lease.ts";
import { WORKER_METRICS, workerSecrets, type WorkerLog } from "../worker-runtime/log.ts";
import { readDigestOutcome } from "../worker-runtime/outcome.ts";
import { pollUntilAborted } from "../worker-runtime/poll.ts";
import { boundedProvider } from "../worker-runtime/provider.ts";
import { readReleaseGate } from "../worker-runtime/release-gate.ts";
import { createStopRunner, type StopRunnerDependencies } from "./runner.ts";
import { loadStopSigner, type StopSigner } from "./signer.ts";
import { createStopStore } from "./store.ts";

type Environment = Readonly<Record<string, string | undefined>>;

export const APP_STOPS = "app-stops";
/** Aftermath's prices change about this often. */
const PASS_MS = 1_000;
/** A process that died is replaced after this. Losing the lease is harmless: a ticket runs once. */
const LEASE_MS = 15_000;
/** The key's SUI and Sui's epoch, for the network fee of the next runs. */
const GAS_MS = 5_000;
const GATE_MS = 60_000;

/** Pays, simulates, signs and sends one run. Its network fee is read ahead, so that a stop doesn't wait for it. */
export function stopSender({ client, signer, config, now = Date.now }: Readonly<{ client: SuiGrpcClient; signer: StopSigner; config: Pick<WorkerConfig, "gasBudgetMist" | "timings">; now?: () => number }>) {
  const provider = boundedProvider(config.timings.providerTimeoutMs);
  let gas: Readonly<{ read: SenderBalanceGas; atMs: number }> | null = null;
  async function freshGas(): Promise<SenderBalanceGas> {
    if (gas && now() - gas.atMs < GAS_MS) return gas.read;
    const read = await readSenderBalanceGas({ client, provider, sender: signer.address, chainIdentifier: await chainIdentifier(client, provider) });
    if (!read) throw new Error("The Sui node changed its chain.");
    gas = { read, atMs: now() };
    return read;
  }
  const send: StopRunnerDependencies["send"] = async (run: StopRun, signed) => {
    const transaction = runStopTransaction(run);
    const { chain, ...paying } = await freshGas();
    if (budgetSenderBalanceGas(transaction, { chain, ...paying }, config.gasBudgetMist).kind !== "ready") return { outcome: "not-submitted", reason: "insufficient-gas", digest: null };
    const result = await attemptOnce({
      client, bounds: config.timings,
      // Every input names its version, so nothing is read for this.
      bytes: await transaction.build(),
      sign: (bytes) => signer.sign(bytes, run, chain),
      async beforeSubmit(digest) {
        await signed(digest);
        return true;
      },
      reconcile: async () => null,
    });
    // A new epoch refuses the old one's bytes.
    if (result.outcome !== "executed") gas = null;
    return result;
  };
  return Object.freeze({
    send, freshGas,
    async outcomeOf(digest: string) {
      const { kind } = await readDigestOutcome(client, provider, digest, { effects: true });
      return kind === "executed" || kind === "failed" ? kind : null;
    },
  });
}

/** Whether every release check is recorded for this key. A database that doesn't answer keeps the last answer. */
function releaseGate({ config, pool, signer, log }: Readonly<{ config: WorkerConfig; pool: Pool; signer: StopSigner; log: WorkerLog }>) {
  let open = false;
  let readAtMs = -Infinity;
  return async (): Promise<boolean> => {
    if (config.environment !== "production") return true;
    if (Date.now() - readAtMs < GATE_MS) return open;
    try {
      const { selection } = config;
      const missing = selection ? await readReleaseGate(pool, { role: APP_STOPS, network: selection.network, fingerprint: selection.deployment, signerAddress: signer.address }) : ["deployment"];
      open = missing.length === 0;
      if (!open) log(WORKER_METRICS.configBlocked, { reasons: `release-gate-open:${missing.join("+")}` });
      readAtMs = Date.now();
    } catch (error) {
      log(WORKER_METRICS.jobError, { job: "release-gate", error: errorLabel(error) });
    }
    return open;
  };
}

export async function runAppStops(environment: Environment, signal: AbortSignal): Promise<void> {
  const config = workerConfigFromEnvironment(environment);
  const webhookUrl = trustedUrlSetting(environment, "BLAST_WORKER_ALERT_WEBHOOK_URL", config.environment === "production");
  const signer = loadStopSigner(environment, config.gasBudgetMist);

  await runWorker({ name: APP_STOPS, environment, config, secrets: workerSecrets(environment), webhookUrl }, signal, ({ log, client, pool, alerts, holder }) => {
    const { send, freshGas, outcomeOf } = stopSender({ client, signer, config });
    const lease = leases(pool, holder, LEASE_MS);
    const released = releaseGate({ config, pool, signer, log });
    const key = `mainnet:${signer.address}`;
    const runner = createStopRunner({
      executor: signer.address, chain: createAftermathChain(() => client), store: createStopStore(pool, signer.address), alerts, log, atOnce: config.batchSize, send, outcomeOf,
      async canPay() {
        const { balanceMist } = await freshGas();
        if (balanceMist < config.fundingAlertMist) {
          void alerts.raise(`relayer_low:${APP_STOPS}`, { address: signer.address, balanceMist: String(balanceMist), thresholdMist: String(config.fundingAlertMist) });
        }
        return balanceMist >= config.gasBudgetMist;
      },
    });
    let leads = false;
    /** Without the database, whoever had the lease goes on: stops must run then too, and nobody else can take it. */
    async function leading(): Promise<boolean> {
      try {
        const had = leads;
        leads = await lease.renew(APP_STOPS, key) || await lease.acquire(APP_STOPS, key);
        if (had && !leads) runner.forget();
      } catch (error) {
        log(WORKER_METRICS.jobError, { job: "lease", error: errorLabel(error) });
      }
      return leads;
    }
    return {
      jobs: [APP_STOPS],
      async run(stop) {
        await pollUntilAborted(stop, async () => {
          const startedAtMs = Date.now();
          try {
            if (await released() && await leading()) await runner.pass();
          } catch (error) {
            log(WORKER_METRICS.jobError, { job: APP_STOPS, error: errorLabel(error) });
          }
          return Math.max(0, PASS_MS - (Date.now() - startedAtMs));
        });
        await runner.idle();
        if (leads) await lease.release(APP_STOPS, key).catch(() => undefined);
      },
    };
  });
}
