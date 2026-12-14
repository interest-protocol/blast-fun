SET LOCAL lock_timeout = '3s';

-- A quote and a fill are different facts. Leave historical rows untouched
-- when there is no chain evidence available to reconstruct an old fill.
ALTER TABLE social_telegram_orders
  ADD COLUMN settled_output TEXT,
  ADD COLUMN settled_checkpoint TEXT,
  ADD COLUMN settled_event_index INTEGER,
  ADD CONSTRAINT social_telegram_orders_settlement CHECK (
    CASE WHEN status = 'confirmed' OR (status = 'failed' AND digest IS NOT NULL) THEN
      mode = 'live' AND digest IS NOT NULL
      AND settled_checkpoint IS NOT NULL AND settled_checkpoint ~ '^[1-9][0-9]{0,19}$'
      AND settled_checkpoint::numeric <= 18446744073709551615
      AND CASE WHEN status = 'confirmed' THEN
        settled_output IS NOT NULL AND settled_output ~ '^[0-9]{1,20}([.][0-9]{1,10})?$'
        AND settled_output::numeric >= minimum::numeric
        AND settled_event_index IS NOT NULL AND settled_event_index >= 0
      ELSE settled_output IS NULL AND settled_event_index IS NULL END
    ELSE settled_output IS NULL AND settled_checkpoint IS NULL AND settled_event_index IS NULL
    END
  ) NOT VALID;

GRANT UPDATE (settled_output, settled_checkpoint, settled_event_index)
  ON TABLE social_telegram_orders TO blast_web;
