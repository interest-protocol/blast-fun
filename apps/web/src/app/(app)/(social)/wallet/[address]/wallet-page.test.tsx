import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const ADDRESS = "0x" + "3c".repeat(32);
let owner: () => Promise<string | null>;
const reads: string[] = [];
Object.assign(globalThis, { walletPageRead: (name: string) => {
  reads.push(name);
  return name === "owner" ? owner() : Promise.reject(new Error("backend unavailable"));
} });
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (decodeURI(context.parentURL ?? "").includes("/wallet/[address]/page")) {
      if (specifier.endsWith("/social-reads.ts")) return { shortCircuit: true, url: "data:text/javascript,const read=globalThis.walletPageRead;export const readWalletOwnerFromBackend=()=>read('owner');export const readWalletPageFromBackend=()=>read('page');export const readWalletSnapshotFromBackend=()=>read('snapshot')" };
      if (specifier.endsWith("/profile-reads.ts")) return { shortCircuit: true, url: "data:text/javascript,export const requestNow=()=>0" };
      if (specifier === "next/server") return { shortCircuit: true, url: "data:text/javascript,export const connection=async()=>{}" };
    }
    return nextResolve(specifier, context);
  },
});
const { default: WalletPage } = await import("./page");
const open = () => WalletPage({ params: Promise.resolve({ address: ADDRESS }) });

test("a public account's wallet opens its profile with that wallet chosen, without reading what the wallet holds", async () => {
  owner = async () => "kai";
  await assert.rejects(open(), (error: Error & { digest?: string }) => error.digest!.includes(`;/@kai?wallet=${ADDRESS};`));
  assert.ok(!reads.includes("page"));
});

test("a wallet nobody public holds, or whose owner could not be read, keeps its own page", async () => {
  for (const answer of [async () => null, async () => { throw new Error("backend unavailable"); }]) {
    owner = answer;
    assert.equal((await open()).props.address, ADDRESS);
  }
});
