import assert from 'node:assert/strict';
import test from 'node:test';
import { migrationFaults } from './migration-order.mjs';

const files = (...names) => Object.fromEntries(names.flatMap((name) => ['up', 'down'].map((way) => [`${name}.${way}.sql`, name])));
const main = files('0001_accounts', '0002_coins');
const faults = (head, dev = main) => migrationFaults({ head, base: main, main, dev });

test('a new migration goes after every one either branch holds', () => {
  assert.deepEqual(faults(main), []);
  assert.deepEqual(faults({ ...main, ...files('0003_names') }), []);
  assert.match(faults({ ...main, ...files('0002_names') })[0], /^0002_names: another branch already holds 0002/);
  assert.match(faults({ ...main, ...files('0003_names') }, { ...main, ...files('0003_boosts') })[0], /already holds 0003/);
  assert.match(faults({ ...main, ...files('0003_coins') })[0], /^0003_coins: 0002_coins is there already/);
  assert.match(faults({ ...main, ...files('0003_names', '0004_names') }).join(), /^0004_names: 0003_names is there already/);
  assert.equal(faults({ ...main, ...files('0003_names', '0003_boosts') }).length, 2, 'two of one number in one change');
});

test('a migration main holds stays as it is; a branch that lacks it yet is only behind', () => {
  assert.match(faults({ ...main, '0002_coins.up.sql': 'edited' })[0], /^0002_coins\.up\.sql: it is applied/);
  assert.deepEqual(migrationFaults({ head: files('0001_accounts'), base: files('0001_accounts'), main, dev: main }), []);
  assert.match(faults(files('0001_accounts')).join(), /0002_coins\.up\.sql: main holds it, so it stays/);
  assert.throws(() => faults({ ...main, 'names.up.sql': 'a' }), /starts with its four-digit number/);
});
