-- 0006: optimistic row version for observation corrections.
-- A queued correction must never overwrite a newer server edit made after the
-- client last read the row. Each successful update increments version; clients
-- that reconciled from a known server row send that version back and receive a
-- conflict instead of overwriting a newer revision.

ALTER TABLE observations
  ADD COLUMN version integer NOT NULL DEFAULT 1;

COMMENT ON COLUMN observations.version IS
  'Optimistic concurrency version incremented on every correction.';
