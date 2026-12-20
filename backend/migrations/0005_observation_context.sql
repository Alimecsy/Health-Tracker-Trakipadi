-- 0005: explicit sleep waking date and one-tap glucose context.
--
-- Sleep quality belongs to the morning it describes, which is not necessarily
-- the moment it is entered. waking_date is a plain calendar date in the pilot's
-- local time zone (Africa/Lagos), so a late-evening or after-midnight entry is
-- attached to the correct night.
--
-- Glucose context records only what the person reported:
--   fasting    -> no food yet, as reported by the user
--   has_eaten  -> the user has eaten
--   NULL       -> unknown or not reported. Fasting is never inferred from the clock.

ALTER TABLE observations
  ADD COLUMN waking_date date;

-- Existing sleep rows were recorded against their morning timestamp.
UPDATE observations
SET waking_date = (measured_at AT TIME ZONE 'Africa/Lagos')::date
WHERE kind = 'sleep_quality';

-- Normalise the pre-pilot free-text values without inventing a fasting state.
UPDATE observations
SET glucose_meal_context = CASE
    WHEN glucose_meal_context = 'fasting' THEN 'fasting'
    WHEN glucose_meal_context IN ('has_eaten', 'ate', 'after meal', 'after meals')
      THEN 'has_eaten'
    ELSE NULL
  END
WHERE kind = 'glucose'
  AND glucose_meal_context IS NOT NULL;

ALTER TABLE observations
  ADD CONSTRAINT observations_waking_date_check CHECK (
    (kind = 'sleep_quality') = (waking_date IS NOT NULL)
  ),
  ADD CONSTRAINT observations_glucose_context_check CHECK (
    glucose_meal_context IS NULL
    OR glucose_meal_context IN ('fasting', 'has_eaten')
  );

CREATE INDEX observations_profile_waking_date_idx
  ON observations (profile_id, waking_date DESC, created_at DESC)
  WHERE waking_date IS NOT NULL;

COMMENT ON COLUMN observations.waking_date IS
  'For sleep_quality only: the local (Africa/Lagos) date of the morning the sleep ended.';
COMMENT ON COLUMN observations.glucose_meal_context IS
  'User-reported fasting/has_eaten, or NULL for unknown. Never inferred.';
