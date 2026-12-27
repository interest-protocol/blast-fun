# Recover an old presale draft

This turns a guest draft saved in the old recipient format into a file the create page can import.
Save the coin list from blast-infra's database first:

```sql
SELECT json_build_object('coins', json_agg(coin ORDER BY coin.position)) FROM chain_read_v1.listed_coins coin;
```

Then, from the repository root:

```sh
node --no-warnings --import ./scripts/test-tsx-hooks.mjs --experimental-strip-types \
  scripts/migrations/recipient-draft-v1/recover.ts <export.json> <new-output.json> <coins.json>
```

Do not edit the export first: the output carries its hash. Keep it until the imported draft is saved.
