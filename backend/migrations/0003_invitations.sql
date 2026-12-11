-- 0003: single-use, expiring invitations tied to a verified email address.
-- Acceptance is enforced in the API while holding a row lock.

CREATE TABLE profile_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES patient_profiles(id) ON DELETE CASCADE,
  email citext NOT NULL,
  role text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  invited_by_account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  accepted_by_account_id uuid REFERENCES accounts(id) ON DELETE SET NULL,
  revoked_at timestamptz,
  CONSTRAINT profile_invitations_role_check
    CHECK (role IN ('viewer', 'recorder')),
  CONSTRAINT profile_invitations_expiry_after_creation
    CHECK (expires_at > created_at),
  CONSTRAINT profile_invitations_acceptance_pair
    CHECK ((accepted_at IS NULL) = (accepted_by_account_id IS NULL)),
  CONSTRAINT profile_invitations_email_not_blank
    CHECK (length(btrim(email::text)) > 3)
);

-- At most one outstanding invitation per email per profile.
CREATE UNIQUE INDEX profile_invitations_active_email_unique
  ON profile_invitations (profile_id, email)
  WHERE accepted_at IS NULL AND revoked_at IS NULL;

CREATE INDEX profile_invitations_email_active_idx
  ON profile_invitations (email)
  WHERE accepted_at IS NULL AND revoked_at IS NULL;
