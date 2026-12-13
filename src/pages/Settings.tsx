import React, { useEffect, useRef, useState } from 'react';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { JoinProfileForm } from '../components/JoinProfileForm';
import { useAuth } from '../contexts/AuthContext';
import { api } from '../services/api';
import { ProfileInvitation, ProfileMember, ProfileRole } from '../types';
import { toast } from 'react-hot-toast';

type AssignableRole = Exclude<ProfileRole, 'owner'>;

const roleLabels: Record<ProfileRole, string> = {
  owner: 'Owner',
  recorder: 'Recorder',
  viewer: 'Viewer',
};

const roleClasses: Record<ProfileRole, string> = {
  owner: 'bg-blue-100 text-blue-700',
  recorder: 'bg-emerald-100 text-emerald-700',
  viewer: 'bg-gray-100 text-gray-700',
};

const roleDescriptions: Record<ProfileRole, string> = {
  owner: 'You manage readings, access and invitations, and can correct any entry.',
  recorder: 'You can add readings and correct or delete your own entries.',
  viewer: 'You can read the dashboard, history and reports.',
};

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function formatExpiry(value: string): string {
  return new Date(value).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const Settings: React.FC = () => {
  const { user, activeProfile, refreshProfiles, logout } = useAuth();

  const [members, setMembers] = useState<ProfileMember[]>([]);
  const [invitations, setInvitations] = useState<ProfileInvitation[]>([]);
  const [snapshotProfileId, setSnapshotProfileId] = useState<string | null>(null);
  const [isLoadingAccess, setIsLoadingAccess] = useState(false);
  const [accessError, setAccessError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<AssignableRole>('viewer');
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [isInviting, setIsInviting] = useState(false);
  const [issuedInvitation, setIssuedInvitation] = useState<{
    token: string;
    email: string;
    role: AssignableRole;
    expiresAt: string;
  } | null>(null);

  const [busyAccountId, setBusyAccountId] = useState<string | null>(null);
  const [busyInvitationId, setBusyInvitationId] = useState<string | null>(null);

  const profileId = activeProfile?.id ?? null;
  const isOwner = activeProfile?.role === 'owner';

  // Async controls must only apply their result to the account/profile that
  // started them. The ref is refreshed on every render so a response that
  // arrives after a profile switch cannot repopulate the new screen.
  const requestScopeRef = useRef({
    accountId: user?.id ?? null,
    profileId,
  });
  requestScopeRef.current = { accountId: user?.id ?? null, profileId };

  const isCurrentScope = (scope: { accountId: string; profileId: string }) =>
    requestScopeRef.current.accountId === scope.accountId &&
    requestScopeRef.current.profileId === scope.profileId;

  // A one-time code belongs to the profile it was issued for. Clear it (and any
  // half-finished controls) when the owner switches profile or loses the owner
  // role, so another patient's access screen is never shown. A fresh profile
  // always starts with the safest invitation role.
  useEffect(() => {
    setInviteEmail('');
    setInviteRole('viewer');
    setInviteError(null);
    setIssuedInvitation(null);
    setIsInviting(false);
    setBusyAccountId(null);
    setBusyInvitationId(null);
  }, [user?.id, profileId, isOwner]);

  useEffect(() => {
    if (!profileId || !isOwner) {
      setMembers([]);
      setInvitations([]);
      setSnapshotProfileId(null);
      setAccessError(null);
      setIsLoadingAccess(false);
      return;
    }

    let cancelled = false;

    const loadAccess = async () => {
      setIsLoadingAccess(true);
      setAccessError(null);
      // Never show the previous profile's member list while the new one loads.
      setMembers([]);
      setInvitations([]);
      setSnapshotProfileId(null);

      try {
        const [memberResponse, invitationResponse] = await Promise.all([
          api.listMembers(profileId),
          api.listInvitations(profileId),
        ]);

        if (cancelled) return;

        setMembers(memberResponse.members);
        setInvitations(invitationResponse.invitations);
        setSnapshotProfileId(profileId);
      } catch (error) {
        if (cancelled) return;

        setAccessError(errorMessage(error, 'Could not load profile access'));
        // A 403 or 404 also notifies the auth context, which re-reads roles.
        void refreshProfiles().catch(() => {});
      } finally {
        if (!cancelled) setIsLoadingAccess(false);
      }
    };

    void loadAccess();

    return () => {
      cancelled = true;
    };
  }, [profileId, isOwner, reloadToken, refreshProfiles]);

  const reloadAccess = () => setReloadToken((current) => current + 1);

  const currentSnapshot = snapshotProfileId === profileId;
  const visibleMembers = currentSnapshot ? members : [];
  const visibleInvitations = currentSnapshot ? invitations : [];

  const handleInvite = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!profileId || !user) return;

    const scope = { accountId: user.id, profileId };
    const email = inviteEmail.trim();
    if (!email) {
      setInviteError('Enter the email address of the person you want to invite.');
      return;
    }

    setIsInviting(true);
    setInviteError(null);
    setIssuedInvitation(null);

    try {
      const { invitation, token } = await api.inviteMember(profileId, email, inviteRole);
      if (!isCurrentScope(scope)) return;

      setIssuedInvitation({
        token,
        email: invitation.email,
        role: invitation.role,
        expiresAt: invitation.expiresAt,
      });
      setInviteEmail('');
      setInviteRole('viewer');
      toast.success('Invitation created');
      reloadAccess();
    } catch (error) {
      if (!isCurrentScope(scope)) return;
      setInviteError(errorMessage(error, 'Could not create the invitation'));
    } finally {
      if (isCurrentScope(scope)) setIsInviting(false);
    }
  };

  const handleCancelInvitation = async (invitation: ProfileInvitation) => {
    if (!profileId || !user) return;

    const scope = { accountId: user.id, profileId };
    setBusyInvitationId(invitation.id);
    try {
      await api.revokeInvitation(profileId, invitation.id);
      if (!isCurrentScope(scope)) return;

      if (issuedInvitation?.email === invitation.email) {
        setIssuedInvitation(null);
      }
      toast.success('Invitation cancelled');
      reloadAccess();
    } catch (error) {
      if (!isCurrentScope(scope)) return;
      toast.error(errorMessage(error, 'Could not cancel the invitation'));
    } finally {
      if (isCurrentScope(scope)) setBusyInvitationId(null);
    }
  };

  const handleRoleChange = async (member: ProfileMember, role: AssignableRole) => {
    if (!profileId || !user || member.role === role) return;

    const scope = { accountId: user.id, profileId };
    setBusyAccountId(member.accountId);
    try {
      await api.updateMemberRole(profileId, member.accountId, role);
      if (!isCurrentScope(scope)) return;

      setMembers((current) =>
        current.map((item) =>
          item.accountId === member.accountId ? { ...item, role } : item
        )
      );
      toast.success(`${member.name} is now a ${roleLabels[role].toLowerCase()}`);
    } catch (error) {
      if (!isCurrentScope(scope)) return;
      toast.error(errorMessage(error, 'Could not change this role'));
    } finally {
      if (isCurrentScope(scope)) setBusyAccountId(null);
    }
  };

  const handleRemoveMember = async (member: ProfileMember) => {
    if (!profileId || !user) return;
    if (
      !window.confirm(
        `Remove ${member.name}'s access to ${activeProfile?.displayName}? Their login will stay active.`
      )
    ) {
      return;
    }

    const scope = { accountId: user.id, profileId };
    setBusyAccountId(member.accountId);
    try {
      await api.removeMember(profileId, member.accountId);
      if (!isCurrentScope(scope)) return;

      setMembers((current) =>
        current.filter((item) => item.accountId !== member.accountId)
      );
      toast.success(`${member.name}'s access was removed`);
      reloadAccess();
    } catch (error) {
      if (!isCurrentScope(scope)) return;
      toast.error(errorMessage(error, 'Could not remove this member'));
    } finally {
      if (isCurrentScope(scope)) setBusyAccountId(null);
    }
  };

  const handleCopyToken = async () => {
    if (!issuedInvitation || !user || !profileId) return;

    const scope = { accountId: user.id, profileId };
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('Clipboard is not available');
      }
      await navigator.clipboard.writeText(issuedInvitation.token);
      if (!isCurrentScope(scope)) return;
      toast.success('Invitation code copied');
    } catch {
      if (!isCurrentScope(scope)) return;
      toast.error('Could not copy the code. Select it and copy it manually.');
    }
  };

  if (!user) return null;

  return (
    <div className="p-4 max-w-2xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Settings</h1>
        <p className="text-gray-600 mt-1">Your account and patient-profile access.</p>
      </div>

      <section className="bg-white p-6 rounded-xl shadow-sm border border-gray-200">
        <h2 className="text-lg font-semibold text-gray-900 mb-4">Account</h2>
        <dl className="space-y-3">
          <div>
            <dt className="text-sm font-medium text-gray-500">Name</dt>
            <dd className="text-gray-900">{user.name}</dd>
          </div>
          <div>
            <dt className="text-sm font-medium text-gray-500">Email address</dt>
            <dd className="text-gray-900 break-all">{user.email}</dd>
          </div>
        </dl>
      </section>

      <section className="bg-white p-6 rounded-xl shadow-sm border border-gray-200">
        <h2 className="text-lg font-semibold text-gray-900 mb-4">
          Active patient profile
        </h2>

        {activeProfile ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <p className="font-medium text-gray-900">{activeProfile.displayName}</p>
              <span
                className={`text-xs font-medium px-2 py-1 rounded-full ${roleClasses[activeProfile.role]}`}
              >
                {roleLabels[activeProfile.role]}
              </span>
            </div>
            <p className="text-sm text-gray-600">{roleDescriptions[activeProfile.role]}</p>
          </div>
        ) : (
          <p className="text-sm text-gray-600">
            No patient profile is selected. Create or join one from the dashboard.
          </p>
        )}
      </section>

      {activeProfile && isOwner && (
        <>
          <section className="bg-white p-6 rounded-xl shadow-sm border border-gray-200">
            <h2 className="text-lg font-semibold text-gray-900 mb-1">
              People with access
            </h2>
            <p className="text-sm text-gray-600 mb-4">
              Only you, the owner, can invite people or change their roles.
            </p>

            {isLoadingAccess && (
              <p className="text-sm text-gray-500">Loading access...</p>
            )}

            {accessError && (
              <p role="alert" className="text-sm text-red-600">
                {accessError}
              </p>
            )}

            {!isLoadingAccess && !accessError && (
              <ul className="divide-y divide-gray-100">
                {visibleMembers.map((member) => {
                  const isSelf = member.accountId === user.id;

                  return (
                    <li
                      key={member.accountId}
                      className="py-3 flex flex-col sm:flex-row sm:items-center gap-3"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-gray-900 truncate">
                          {member.name}
                          {isSelf ? ' (you)' : ''}
                        </p>
                        <p className="text-sm text-gray-500 break-all">{member.email}</p>
                      </div>

                      {member.role === 'owner' ? (
                        <span
                          className={`self-start text-xs font-medium px-2 py-1 rounded-full ${roleClasses.owner}`}
                        >
                          Owner
                        </span>
                      ) : (
                        <div className="flex items-center gap-2">
                          <label className="sr-only" htmlFor={`role-${member.accountId}`}>
                            Role for {member.name}
                          </label>
                          <select
                            id={`role-${member.accountId}`}
                            aria-label={`Role for ${member.name}`}
                            value={member.role}
                            onChange={(event) =>
                              void handleRoleChange(
                                member,
                                event.target.value as AssignableRole
                              )
                            }
                            disabled={busyAccountId === member.accountId}
                            className="border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white"
                          >
                            <option value="viewer">Viewer</option>
                            <option value="recorder">Recorder</option>
                          </select>
                          <button
                            type="button"
                            aria-label={`Remove ${member.name}`}
                            onClick={() => void handleRemoveMember(member)}
                            disabled={busyAccountId === member.accountId}
                            className="text-sm font-medium text-red-600 px-2 py-2 rounded-lg hover:bg-red-50 disabled:opacity-50"
                          >
                            Remove
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="bg-white p-6 rounded-xl shadow-sm border border-gray-200">
            <h2 className="text-lg font-semibold text-gray-900 mb-1">Invitations</h2>
            <p className="text-sm text-gray-600 mb-4">
              Invitations are single-use, expire after seven days and only work for
              the invited email address. Email delivery is not enabled yet, so share
              the code directly.
            </p>

            <form onSubmit={handleInvite} className="space-y-3" noValidate>
              <div>
                <label
                  htmlFor="invite-email"
                  className="block text-sm font-medium text-gray-700 mb-1"
                >
                  Invited email address
                </label>
                <Input
                  id="invite-email"
                  type="email"
                  value={inviteEmail}
                  onChange={(event) => {
                    setInviteEmail(event.target.value);
                    setInviteError(null);
                  }}
                  placeholder="name@example.test"
                  autoComplete="off"
                  disabled={isInviting}
                />
              </div>

              <div>
                <label
                  htmlFor="invite-role"
                  className="block text-sm font-medium text-gray-700 mb-1"
                >
                  Invitation role
                </label>
                <select
                  id="invite-role"
                  value={inviteRole}
                  onChange={(event) =>
                    setInviteRole(event.target.value as AssignableRole)
                  }
                  disabled={isInviting}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white"
                >
                  <option value="viewer">Viewer — read only</option>
                  <option value="recorder">Recorder — add and correct own readings</option>
                </select>
              </div>

              {inviteError && (
                <p role="alert" className="text-sm text-red-600">
                  {inviteError}
                </p>
              )}

              <Button type="submit" disabled={isInviting}>
                {isInviting ? 'Creating...' : 'Create invitation'}
              </Button>
            </form>

            {issuedInvitation && (
              <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-4">
                <p className="font-medium text-emerald-900">
                  Invitation created for {issuedInvitation.email}
                </p>
                <p className="text-sm text-emerald-800 mt-1">
                  Share this code directly. It will not be shown again.
                </p>
                <div className="flex flex-wrap items-center gap-2 mt-3">
                  <code
                    data-testid="invitation-token"
                    className="break-all rounded bg-white border border-emerald-200 px-3 py-2 text-sm text-gray-900"
                  >
                    {issuedInvitation.token}
                  </code>
                  <Button type="button" size="sm" variant="outline" onClick={handleCopyToken}>
                    Copy code
                  </Button>
                </div>
                <p className="text-xs text-emerald-800 mt-2">
                  Role: {roleLabels[issuedInvitation.role]} · Expires{' '}
                  {formatExpiry(issuedInvitation.expiresAt)}
                </p>
              </div>
            )}

            <h3 className="text-sm font-semibold text-gray-900 mt-6 mb-2">
              Outstanding invitations
            </h3>

            {visibleInvitations.length === 0 ? (
              <p className="text-sm text-gray-500">No outstanding invitations.</p>
            ) : (
              <ul className="divide-y divide-gray-100">
                {visibleInvitations.map((invitation) => (
                  <li
                    key={invitation.id}
                    className="py-3 flex flex-col sm:flex-row sm:items-center gap-2"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-gray-900 break-all">
                        {invitation.email}
                      </p>
                      <p className="text-xs text-gray-500">
                        {roleLabels[invitation.role]} · expires{' '}
                        {formatExpiry(invitation.expiresAt)}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label={`Cancel invitation for ${invitation.email}`}
                      onClick={() => void handleCancelInvitation(invitation)}
                      disabled={busyInvitationId === invitation.id}
                      className="self-start text-sm font-medium text-red-600 px-2 py-2 rounded-lg hover:bg-red-50 disabled:opacity-50"
                    >
                      Cancel
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {activeProfile && !isOwner && (
        <section className="bg-white p-6 rounded-xl shadow-sm border border-gray-200">
          <h2 className="text-lg font-semibold text-gray-900 mb-2">Access</h2>
          <p className="text-sm text-gray-600">
            Only the profile owner can invite people, change roles or remove access.
            Ask the owner if your role needs to change.
          </p>
        </section>
      )}

      <section className="bg-white p-6 rounded-xl shadow-sm border border-gray-200">
        <h2 className="text-lg font-semibold text-gray-900 mb-1">
          Join another patient profile
        </h2>
        <p className="text-sm text-gray-600 mb-4">
          Have an invitation code? You can join another profile without giving up
          access to the profiles you already use.
        </p>
        <JoinProfileForm />
      </section>

      <section className="bg-white p-6 rounded-xl shadow-sm border border-gray-200">
        <h2 className="text-lg font-semibold text-gray-900 mb-4">Account actions</h2>
        <Button
          variant="outline"
          className="w-full text-red-600 border-red-600 hover:bg-red-50"
          onClick={logout}
        >
          Log Out
        </Button>
      </section>
    </div>
  );
};

export default Settings;
