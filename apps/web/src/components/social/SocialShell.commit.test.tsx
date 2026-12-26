import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { toast as sonner } from "sonner";

import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { ALON_READ } from "../../../test/fixtures/social/commit/alon.ts";
import type { CommitFacts, CommitKit } from "./commit/commit-kit";
import { commitSaleOf, commitViewerOf } from "./commit/commit-view";
import { useCommitKit } from "./feed-ui/shell-bridge";
import { SocialViewerProvider } from "./SignInGate";
import { SocialAccountContext } from "./use-social-account";

// Replace only transaction execution; the shell, commit host and toast wiring are real.
const execution = registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith("/social/commit/commit-run.ts")) return {
      format: "module",
      shortCircuit: true,
      source: `export async function runCommitFor(input) {
        return input.blockers.length
          ? { status: "failed", message: "Nothing was sent.", digest: null }
          : { status: "sent", amount: input.input.quoteAtoms, digest: input.sale.hardCapped ? "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKk" : input.input.swapQuoteId ? "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKm" : input.input.quoteAtoms === "1000000000000" ? "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKj" : "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi" };
      }`,
    };
    return nextLoad(url, context);
  },
});
const { SocialShell } = await import("./SocialShell");

test("a homepage presale purchase confirms success through the real shell host, with one notification region", async (t) => {
  t.after(() => execution.deregister());
  let kit: CommitKit | null = null;
  function Purchase() { kit = useCommitKit(); return <p>Presale purchase</p>; }
  const router = { push() {}, replace() {}, prefetch() {} } as unknown as AppRouterInstance;
  const html = renderToStaticMarkup(
    <AppRouterContext value={router}>
      <PathnameContext value="/">
        <SocialAccountContext value={{ status: "signed_out", account: null, refresh() {} }}>
          <SocialViewerProvider signedIn callsign="kai">
            <SocialShell presaleDeployed><Purchase /></SocialShell>
          </SocialViewerProvider>
        </SocialAccountContext>
      </PathnameContext>
    </AppRouterContext>,
  );
  assert.equal([...html.matchAll(/aria-label="Notifications"[^>]*aria-live="polite"/g)].length, 1);
  assert.ok(kit);
  const host: CommitKit = kit;
  t.after(() => host.quotes.dispose());
  const sale = commitSaleOf(ALON_READ, { suiUsd: null });
  assert.ok(sale);
  const facts: CommitFacts = {
    detail: ALON_READ, sale, viewer: commitViewerOf({ sale, wallet: null, entry: null, allowlist: null }), blockers: [], proof: null,
    wallet: { address: `0x${"a".repeat(64)}`, signer: "wallet", fee: "wallet", coins: [], as_of_ms: 0 },
  };
  const input = { payWith: "TSUI", pay: 10, quote: 10, usd: 0, why: "", quoteAtoms: "10000000000", paymentSymbol: "TSUI" };
  // The page the trader buys from: anywhere but the presale's own, the message leads there.
  Object.assign(globalThis, { window: { location: { pathname: "/" } } });
  t.after(() => Reflect.deleteProperty(globalThis, "window"));
  const before = sonner.getToasts().length;
  const sent = await host.send(facts, input);
  assert.equal(sent.status, "sent");
  assert.equal(sonner.getToasts().length, before + 1, "the successful purchase must show a toast");
  const toast = sonner.getToasts().at(-1)!;
  assert.ok("jsx" in toast);
  const message = renderToStaticMarkup(toast.jsx);
  assert.match(message, /Contribution confirmed/);
  assert.match(message, /10 TSUI.*ALON/);
  assert.match(message, /View presale/);
  assert.match(message, /href="https:\/\/suiscan.xyz\/mainnet\/tx\/4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi"/);
  assert.equal(toast.duration, 10_000, "long enough to open the explorer");
  let confirmed = false;
  await host.send(facts, { ...input, pay: 1000, quote: 1000, quoteAtoms: "1000000000000" }, {
    onConfirmed() { confirmed = true; },
  });
  assert.equal(confirmed, true, "the window that sent it hears that it went in");
  assert.equal(sonner.getToasts().length, before + 2, "each confirmed purchase shows one toast");
  // A routed purchase says what left the wallet and what landed (the sealed min_out), from their atoms, rounded to read.
  await host.send(facts, { ...input, payWith: "TSUI", pay: 23.538446844, quote: 50.050002345, quoteAtoms: "50050002345", swapQuoteId: "q1.route", paymentSymbol: "SUI", paymentAtoms: "23538446844", paymentDecimals: 9 }, { source: { entryId: "post", through: "Mira" } });
  assert.equal(sonner.getToasts().length, before + 3);
  const routedToast = sonner.getToasts().at(-1)!;
  assert.ok("jsx" in routedToast);
  const routed = renderToStaticMarkup(routedToast.jsx).replaceAll("&nbsp;", "\u00a0");
  assert.match(routed, /Paid 23\.54\u00a0SUI → 50\.05\u00a0TSUI · ALON presale · through Mira’s thesis/);
  // A sale that stops at its target kept only what was left of it: the rest is back in the wallet.
  const { presale, terms } = ALON_READ;
  const nearlyFull = { ...ALON_READ, presale: { ...presale, raised_atoms: String(BigInt(presale.target_atoms) - 4_000_000_000n) }, terms: { ...terms!, hard_cap_from_ms: presale.start_ms } };
  await host.send({ ...facts, detail: nearlyFull, sale: commitSaleOf(nearlyFull, { suiUsd: null }) }, input);
  const partly = sonner.getToasts().at(-1)!;
  assert.ok("jsx" in partly);
  assert.match(renderToStaticMarkup(partly.jsx), /\b4 TSUI to the ALON presale/);
  const refused = await host.send({ ...facts, blockers: ["presale_not_deployed"] }, input);
  assert.equal(refused.status, "refused");
  assert.equal(sonner.getToasts().length, before + 4, "a refusal must not show success");
});
