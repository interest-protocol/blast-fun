-- Validate what 0183 added, outside the transaction that took the table's
-- `ACCESS EXCLUSIVE` lock.
--
-- `VALIDATE CONSTRAINT` scans the table under `SHARE UPDATE EXCLUSIVE`, which
-- does not block `SELECT`, `INSERT`, `UPDATE` or `DELETE`, so notifications
-- keep being read and written while this runs. Validating inside 0183 would
-- have held the stronger lock from its `ALTER TABLE` through both scans.
--
-- A constraint left `NOT VALID` still checks every new row; validating it is
-- what proves the rows already there pass, and what stops a later migration
-- from inheriting a constraint that does not describe its own table.
ALTER TABLE social_notifications VALIDATE CONSTRAINT social_notifications_launch_id_check;
ALTER TABLE social_notifications VALIDATE CONSTRAINT social_notifications_kind_check;
ALTER TABLE social_notifications VALIDATE CONSTRAINT social_notifications_subject_required;
