-- 0004: individual observations.
-- A reading belongs to a patient profile and records the account that entered it.
-- Units are explicit in column names so no reading is ambiguous:
--   bp_systolic_mmhg / bp_diastolic_mmhg -> mmHg
--   pulse_bpm                             -> beats per minute
--   glucose_mgdl                          -> mg/dL
--   temperature_celsius                   -> degrees Celsius
--   sleep_quality                         -> 1-5 self-report
-- Nullable columns mean "not recorded", never zero. Repeated measurements are
-- separate rows; client_observation_id deduplicates offline retries only.

CREATE TABLE observations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES patient_profiles(id) ON DELETE CASCADE,
  author_account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  client_observation_id uuid,
  kind text NOT NULL,
  measured_at timestamptz NOT NULL,
  notes text,
  bp_systolic_mmhg smallint,
  bp_diastolic_mmhg smallint,
  pulse_bpm smallint,
  glucose_mgdl numeric(5,1),
  glucose_meal_context text,
  temperature_celsius numeric(4,1),
  sleep_quality smallint,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT observations_kind_check
    CHECK (kind IN ('blood_pressure', 'glucose', 'temperature', 'sleep_quality')),
  CONSTRAINT observations_notes_length
    CHECK (notes IS NULL OR length(notes) <= 1000),
  CONSTRAINT observations_glucose_context_length
    CHECK (glucose_meal_context IS NULL
      OR length(btrim(glucose_meal_context)) BETWEEN 1 AND 200),
  CONSTRAINT observations_shape_check CHECK (
    (
      kind = 'blood_pressure'
      AND bp_systolic_mmhg IS NOT NULL
      AND bp_diastolic_mmhg IS NOT NULL
      AND bp_systolic_mmhg BETWEEN 50 AND 300
      AND bp_diastolic_mmhg BETWEEN 30 AND 200
      AND bp_systolic_mmhg > bp_diastolic_mmhg
      AND (pulse_bpm IS NULL OR pulse_bpm BETWEEN 20 AND 250)
      AND glucose_mgdl IS NULL
      AND glucose_meal_context IS NULL
      AND temperature_celsius IS NULL
      AND sleep_quality IS NULL
    )
    OR (
      kind = 'glucose'
      AND bp_systolic_mmhg IS NULL
      AND bp_diastolic_mmhg IS NULL
      AND pulse_bpm IS NULL
      AND glucose_mgdl IS NOT NULL
      AND glucose_mgdl BETWEEN 20 AND 600
      AND temperature_celsius IS NULL
      AND sleep_quality IS NULL
    )
    OR (
      kind = 'temperature'
      AND bp_systolic_mmhg IS NULL
      AND bp_diastolic_mmhg IS NULL
      AND pulse_bpm IS NULL
      AND glucose_mgdl IS NULL
      AND glucose_meal_context IS NULL
      AND temperature_celsius IS NOT NULL
      AND temperature_celsius BETWEEN 30 AND 45
      AND sleep_quality IS NULL
    )
    OR (
      kind = 'sleep_quality'
      AND bp_systolic_mmhg IS NULL
      AND bp_diastolic_mmhg IS NULL
      AND pulse_bpm IS NULL
      AND glucose_mgdl IS NULL
      AND glucose_meal_context IS NULL
      AND temperature_celsius IS NULL
      AND sleep_quality IS NOT NULL
      AND sleep_quality BETWEEN 1 AND 5
    )
  )
);

CREATE INDEX observations_profile_measured_idx
  ON observations (profile_id, measured_at DESC, created_at DESC);

CREATE INDEX observations_author_measured_idx
  ON observations (author_account_id, measured_at DESC);

-- Idempotency for queued offline writes; deliberate repeats use a new id.
CREATE UNIQUE INDEX observations_client_id_unique
  ON observations (profile_id, client_observation_id)
  WHERE client_observation_id IS NOT NULL;

CREATE TRIGGER observations_set_updated_at
  BEFORE UPDATE ON observations
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE observations IS
  'One home measurement per row. profile_id is the patient; author_account_id is who entered it.';
COMMENT ON COLUMN observations.measured_at IS
  'When the measurement was taken, not when the row was uploaded.';
COMMENT ON COLUMN observations.client_observation_id IS
  'Client-generated UUID used only to make offline retries idempotent.';
