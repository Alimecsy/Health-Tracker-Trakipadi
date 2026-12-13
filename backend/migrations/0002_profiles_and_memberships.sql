-- 0002: the patient profile ("whose reading") and membership ("who can see it").
-- A login account is never the same thing as the patient profile it can access.

CREATE TABLE patient_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name text NOT NULL,
  created_by_account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  CONSTRAINT patient_profiles_display_name_not_blank
    CHECK (length(btrim(display_name)) BETWEEN 1 AND 200)
);

CREATE TABLE profile_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES patient_profiles(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  role text NOT NULL,
  granted_by_account_id uuid REFERENCES accounts(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  CONSTRAINT profile_memberships_role_check
    CHECK (role IN ('owner', 'recorder', 'viewer'))
);

-- One active membership per account per profile; revoked rows remain for audit.
CREATE UNIQUE INDEX profile_memberships_active_unique
  ON profile_memberships (profile_id, account_id)
  WHERE revoked_at IS NULL;

-- Exactly one active owner per profile.
CREATE UNIQUE INDEX profile_memberships_one_active_owner
  ON profile_memberships (profile_id)
  WHERE role = 'owner' AND revoked_at IS NULL;

CREATE INDEX profile_memberships_account_active_idx
  ON profile_memberships (account_id)
  WHERE revoked_at IS NULL;

CREATE TRIGGER patient_profiles_set_updated_at
  BEFORE UPDATE ON patient_profiles
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER profile_memberships_set_updated_at
  BEFORE UPDATE ON profile_memberships
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
