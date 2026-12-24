import assert from 'node:assert/strict';
import test from 'node:test';
import { Linter } from 'eslint';
import { loadingWords } from './eslint/loading-words.mjs';

const found = (code) => new Linter().verify(code, [{
  files: ['**/*.tsx'],
  languageOptions: { ecmaVersion: 'latest', sourceType: 'module', parserOptions: { ecmaFeatures: { jsx: true } } },
  plugins: { 'blast-ui': { rules: { 'loading-words': loadingWords } } },
  rules: { 'blast-ui/loading-words': 'error' },
}], { filename: 'apps/web/src/components/NewFeature.tsx' }).map(({ ruleId, messageId }) => `${ruleId} ${messageId}`);

test('a wait is never written on the screen', () => {
  for (const code of [
    'const x = <p>Loading trades…</p>',
    'const x = <p>Loading</p>',
    'const x = <p>Checking</p>',
    'const x = <p>Checking {name}…</p>',
    'const x = <>Loading {name}</>',
    'const x = <p>{busy ? "Loading" : value}</p>',
    'const x = <p>{ready ? rows : "Checking balance..."}</p>',
    'const x = <p>{busy ? "Loading" : "Showing"} trades</p>',
    'const x = <p>{`Fetching ${name}…`}</p>',
    'const x = <p className={busy ? "sr-only" : "note"}>Loading trades</p>',
    'const x = <p className={clsx(busy && "sr-only")}>Loading trades</p>',
    'const x = <p>Checking balance</p>',
    'const x = <p>loading trades.</p>',
    'const x = <p>{busy && <Spinner />}Loading trades…</p>',
    'const x = <p>Loading <strong>trades…</strong></p>',
    'const x = <div><strong>Loading trades…</strong></div>',
    'const x = <p>Loading <strong>blast.sui</strong>…</p>',
    'const x = <p>Loading trades… <small>Last price $2.50</small></p>',
    'const x = <Button label="Searching…" />',
    'const x = <Panel working="Checking wallet…" />',
    'const x = { loading: "Finding a route…" }',
  ]) assert.deepEqual(found(code), ['blast-ui/loading-words words'], code);
});

test('the spoken name of a wait stays, and so do sentences that only share a verb', () => {
  for (const code of [
    'const x = <SkeletonLine label="Loading trades…" />',
    'const x = <SpinnerRow label="Loading more…" />',
    'const x = <SkeletonText>Loading</SkeletonText>',
    'const x = <KitButton loading loadingLabel="Checking balance…">Buy</KitButton>',
    'const x = <div aria-label={`Loading ${name}…`} role="status" />',
    'const x = <p className="note sr-only">Fetching trades…</p>',
    'const x = <p className={styles.srOnly}>Loading {name}</p>',
    'const x = <p className={"sr-only"}>Loading trades</p>',
    'const x = <p className={clsx("sr-only", styles.status)}>Loading trades</p>',
    'const x = <p>{busy ? "Loading" : "Saving"} failed. Try again.</p>',
    'const x = <p>Loading failed. Try again.</p>',
    'const x = <p>Loading <strong>failed</strong></p>',
    'const x = <p>Checking this box means you accept the terms.</p>',
    'const x = <p>Refreshing the page won’t cancel your order.</p>',
    'const x = <MainAction verb="Confirm" working="Checking transaction status…" waiting="Checking wallet…" />',
    'const x = <p>Getting started with Blast</p>',
    'const x = { label: "Loading" }',
    'const x = "Couldn’t get a price. Checking again…"',
    'const x = "Waiting for your wallet…"',
  ]) assert.deepEqual(found(code), [], code);
});
