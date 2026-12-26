-- An abandoned draft keeps its submitted and prepared transactions for reconciliation.
ALTER TABLE social_launch_drafts ADD COLUMN abandoned_at TIMESTAMPTZ;
