import React, { useState } from 'react';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { useAuth } from '../contexts/AuthContext';
import { ApiError } from '../services/api';
import { toast } from 'react-hot-toast';

const INVITATION_ERROR_MESSAGES: Record<string, string> = {
  invitation_expired:
    'That invitation has expired. Ask the profile owner for a new code.',
  invitation_used:
    'That invitation has already been used. Each code works only once.',
  invitation_not_found:
    'That invitation is no longer available. It may have been cancelled or already used.',
  invitation_email_mismatch:
    'This invitation was issued to a different email address. Sign in with the invited account.',
  already_member: 'You already have access to this profile.',
  profile_archived: 'This patient profile is no longer active.',
};

export function invitationErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code && INVITATION_ERROR_MESSAGES[error.code]) {
      return INVITATION_ERROR_MESSAGES[error.code];
    }
    return error.message;
  }

  return 'Could not accept the invitation';
}

interface JoinProfileFormProps {
  className?: string;
}

/**
 * Single-use invitation acceptance. Available whether or not the account
 * already owns or belongs to another patient profile.
 */
export const JoinProfileForm: React.FC<JoinProfileFormProps> = ({ className }) => {
  const { acceptInvitation } = useAuth();
  const [token, setToken] = useState('');
  const [isJoining, setIsJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{
    profileName: string;
    isMember: boolean;
  } | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const code = token.trim();

    if (code.length < 16) {
      setError('That invitation code looks incomplete. Check the code and try again.');
      setOutcome(null);
      return;
    }

    setIsJoining(true);
    setError(null);
    setOutcome(null);

    try {
      const result = await acceptInvitation(code);
      setToken('');
      setOutcome({
        profileName: result.profile.displayName,
        isMember: result.isMember,
      });
      if (result.isMember) {
        toast.success(`You can now see ${result.profile.displayName}`);
      }
    } catch (err) {
      setError(invitationErrorMessage(err));
    } finally {
      setIsJoining(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className={className} noValidate>
      <div>
        <label
          htmlFor="join-invitation-code"
          className="block text-sm font-medium text-gray-700 mb-1"
        >
          Invitation code
        </label>
        <Input
          id="join-invitation-code"
          type="text"
          value={token}
          onChange={(event) => {
            setToken(event.target.value);
            setError(null);
            setOutcome(null);
          }}
          placeholder="Paste the single-use code"
          autoComplete="off"
          spellCheck={false}
          disabled={isJoining}
        />
      </div>

      {error && (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {error}
        </p>
      )}

      {outcome?.isMember && (
        <p role="status" className="mt-2 text-sm text-emerald-700">
          You now have access to {outcome.profileName}. Use the profile switcher to move
          between patient profiles.
        </p>
      )}

      {outcome && !outcome.isMember && (
        <p role="status" className="mt-2 text-sm text-amber-700">
          Your invitation was accepted, but access to {outcome.profileName} changed
          before it could be opened. Ask the profile owner for a new invitation.
        </p>
      )}

      <Button type="submit" className="w-full mt-3" disabled={isJoining}>
        {isJoining ? 'Joining...' : 'Join profile'}
      </Button>

      <p className="mt-2 text-xs text-gray-500">
        Codes are single-use, expire after seven days and only work for the email
        address the owner invited.
      </p>
    </form>
  );
};
