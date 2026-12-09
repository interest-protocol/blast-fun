-- A published launch's public links (site, X handle, Telegram) for readers on
-- the replica role, which holds no grant on `social_launch_drafts` (0148): a
-- draft's other columns are private. Only published rows and only these four
-- fields, read the way `social/home/app-home.ts` reads the table.
--
-- No `security_invoker`, on purpose: the view runs with its owner's
-- privileges, which is what lets `blast_replica` read through it without any
-- grant on the table. `security_barrier` (as 0168) keeps a caller's predicate
-- from running before the published-only filter, so no function a reader
-- writes can see an unpublished draft's links.
CREATE VIEW social_launch_draft_links WITH (security_barrier) AS
SELECT published_launch_id,
       body ->> 'site' AS site,
       body ->> 'x_handle' AS x_handle,
       body ->> 'telegram' AS telegram
FROM social_launch_drafts
WHERE published_launch_id IS NOT NULL;

-- Read-only, for the replica role and nobody else. The lookup by launch id
-- uses 0148's unique partial index `social_launch_drafts_published_idx`.
REVOKE ALL ON TABLE social_launch_draft_links FROM PUBLIC;
GRANT SELECT ON TABLE social_launch_draft_links TO blast_replica;
