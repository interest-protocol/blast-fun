import type { CoinFieldProblem, CoinFields } from "#web/components/blast-ui/blocks/coin/coin-fields.ts";
import { launchpadDeployment, type BlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { decodeLaunchpadEvent, getLaunch, LaunchpadTransactions } from "@interest-protocol/blast-sdk/launchpad";
import type { ClientWithCoreApi } from "@mysten/sui/client";
import { Transaction } from "@mysten/sui/transactions";
import { normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";
import { LAUNCH_DESCRIPTION_MAX, LAUNCH_NAME_MAX } from "@blast/core/modules/social/launch/model.ts";
import { findCurrencyRegistration } from "#web/components/launchpad/launch/chain-facts.ts";
import type { CompletionExpectation, LaunchpadActionAdapter } from "#web/components/launchpad/transaction/preflight.ts";

export type EditTarget = Readonly<{ launchId: string; capId: string; coinType: string }>;
export type { CoinFields } from "#web/components/blast-ui/blocks/coin/coin-fields.ts";
export type CoinEdit = Readonly<{ before: CoinFields; after: CoinFields }>;
type Chain = Readonly<{ client: ClientWithCoreApi; deployment: BlastDeployment }>;

export function sameFields(a: CoinFields, b: CoinFields) {
  return a.name === b.name && a.description === b.description && a.iconUrl === b.iconUrl;
}

export function editProblem({ before, after }: CoinEdit): CoinFieldProblem | null {
  if (!after.name.trim()) return { field: "name", action: "Enter a coin name" };
  if (after.name !== before.name && after.name.length > LAUNCH_NAME_MAX) return { field: "name", action: "Shorten the coin name" };
  if (after.description !== before.description && after.description.length > LAUNCH_DESCRIPTION_MAX) return { field: "description", action: "Shorten the description" };
  if (after.iconUrl === before.iconUrl) return null;
  if (!after.iconUrl) return { field: "iconUrl", action: "Add a logo link" };
  const wrong: CoinFieldProblem = { field: "iconUrl", action: "Check the logo link", detail: "Use an HTTPS image link without login details." };
  let url: URL;
  try {
    url = new URL(after.iconUrl);
  } catch {
    return wrong;
  }
  return url.protocol === "https:" && !url.username && !url.password && after.iconUrl.length <= 2048 ? null : wrong;
}

// The metadata object can be reassigned independently of the fee object.
// Check the current launch pointer as well as type, package, token and address.
export async function readEditAuthority({ client, deployment }: Chain, target: EditTarget, signal?: AbortSignal) {
  const { originalPackageId } = launchpadDeployment(deployment);
  const [launch, { objects: [cap] }] = await Promise.all([
    getLaunch(client, target.launchId, originalPackageId),
    client.core.getObjects({ objectIds: [target.capId], signal }),
  ]);
  if (!cap || cap instanceof Error || cap.owner.$kind !== "AddressOwner" ||
      cap.objectId !== target.capId || launch.creatorMetadataCapId !== cap.objectId ||
      launch.objectId !== target.launchId || launch.memeType !== normalizeStructTag(target.coinType)) return null;
  const type = normalizeStructTag(cap.type);
  const matches = type === normalizeStructTag(`${originalPackageId}::creator_authority::CreatorMetadataCap<${launch.memeType}>`);
  const reference = { objectId: cap.objectId, version: cap.version, digest: cap.digest };
  return matches ? { launch, reference, owner: normalizeSuiAddress(cap.owner.AddressOwner) } : null;
}

export async function readCoinFields(client: ClientWithCoreApi, coinType: string, signal?: AbortSignal): Promise<CoinFields> {
  const { coinMetadata } = await client.core.getCoinMetadata({ coinType, signal });
  if (!coinMetadata) throw new Error("Missing coin metadata");
  return { name: coinMetadata.name, description: coinMetadata.description, iconUrl: coinMetadata.iconUrl ?? "" };
}

export async function checkEdit(chain: Chain, target: EditTarget, before: CoinFields, address: string) {
  const [access, current] = await Promise.all([
    readEditAuthority(chain, target), readCoinFields(chain.client, target.coinType),
  ]);
  return access?.owner === address && sameFields(before, current);
}

export function editCompletion(deployment: BlastDeployment, target: EditTarget, after: CoinFields): CompletionExpectation {
  return { kind: "check", check: ({ events }) => events.some(event => {
    try {
      const decoded = decodeLaunchpadEvent(event, deployment.packages.launchpad);
      if (decoded.kind !== "MemeMetadataUpdated" || decoded.memeType !== normalizeStructTag(target.coinType)) return false;
      const { launch_id, name, description, icon_url } = decoded.payload;
      return launch_id === target.launchId && sameFields(after, { name, description, iconUrl: icon_url });
    } catch {
      return false;
    }
  }) };
}

async function readForEdit(chain: Chain, target: EditTarget) {
  const [access, current, currency] = await Promise.all([
    readEditAuthority(chain, target), readCoinFields(chain.client, target.coinType),
    findCurrencyRegistration(chain.client, target.coinType),
  ]);
  return access && currency ? { ...access, currency, current } : null;
}

type EditState = NonNullable<Awaited<ReturnType<typeof readForEdit>>>;
export function coinEditAdapter(target: EditTarget): LaunchpadActionAdapter<CoinEdit, EditState> {
  return {
    action: "edit coin",
    affectedReads: () => [`launch:${target.launchId}`],
    async readFresh(context) {
      return { value: await readForEdit(context, target), objects: [] };
    },
    eligibility({ current, owner }, { signer, input }) {
      if (owner !== signer.address) return { eligible: false, code: "ineligible", message: "This wallet can no longer edit this coin." };
      if (!sameFields(current, input.before)) return { eligible: false, code: "stale-route", message: "Coin details changed. Reopen Edit to see them." };
      const problem = editProblem(input);
      if (problem || sameFields(current, input.after)) return { eligible: false, code: "ineligible", message: problem ? problem.detail ?? `${problem.action}.` : "No changes to save." };
      return { eligible: true };
    },
    preview({ current }, { input: { after } }) {
      const labels = { name: "Name", description: "Description", iconUrl: "Logo" };
      return (Object.keys(labels) as (keyof CoinFields)[]).filter(key => current[key] !== after[key])
        .map(key => ({ key, label: labels[key], value: after[key] || "Remove description" }));
    },
    build({ launch, currency, current, reference }, { deployment, input: { after } }) {
      const tx = new Transaction();
      const { call } = new LaunchpadTransactions(launchpadDeployment(deployment));
      const options = { launch: { ...launch, mutable: false }, memeType: launch.memeType, quoteType: launch.quoteType,
        currency, creatorMetadataCap: tx.objectRef(reference) };
      if (current.name !== after.name) tx.add(call.setName({ ...options, name: after.name }));
      if (current.description !== after.description) tx.add(call.setDescription({ ...options, description: after.description }));
      if (current.iconUrl !== after.iconUrl) tx.add(call.setIconUrl({ ...options, iconUrl: after.iconUrl }));
      return tx;
    },
    completion: { kind: "event", source: "launchpad", event: "MemeMetadataUpdated" },
    completionFor: (_, { deployment, input }) => editCompletion(deployment, target, input.after),
  };
}
