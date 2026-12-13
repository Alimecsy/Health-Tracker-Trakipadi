import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Settings from './Settings';
import { ApiError } from '../services/api';
import { PatientProfile, ProfileInvitation, ProfileMember } from '../types';

const mocks = vi.hoisted(() => ({
  auth: {
    user: {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Amina Owner',
      email: 'owner@example.test',
    },
    activeProfile: {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      displayName: 'Margaret Example',
      role: 'owner',
    } as { id: string; displayName: string; role: string } | null,
    refreshProfiles: vi.fn(),
    logout: vi.fn(),
    acceptInvitation: vi.fn(),
  },
  listMembers: vi.fn(),
  listInvitations: vi.fn(),
  inviteMember: vi.fn(),
  revokeInvitation: vi.fn(),
  updateMemberRole: vi.fn(),
  removeMember: vi.fn(),
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => mocks.auth,
}));

vi.mock('../services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      listMembers: mocks.listMembers,
      listInvitations: mocks.listInvitations,
      inviteMember: mocks.inviteMember,
      revokeInvitation: mocks.revokeInvitation,
      updateMemberRole: mocks.updateMemberRole,
      removeMember: mocks.removeMember,
    },
  };
});

vi.mock('react-hot-toast', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

const OWNER_PROFILE: PatientProfile = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  displayName: 'Margaret Example',
  role: 'owner',
};

const SECOND_PROFILE: PatientProfile = {
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  displayName: 'Tom Example',
  role: 'owner',
};

const VIEWER_PROFILE: PatientProfile = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  displayName: 'Margaret Example',
  role: 'viewer',
};

const OWNER_MEMBER: ProfileMember = {
  accountId: '11111111-1111-4111-8111-111111111111',
  email: 'owner@example.test',
  name: 'Amina Owner',
  role: 'owner',
  grantedAt: '2026-12-01T10:00:00.000Z',
};

const VIEWER_MEMBER: ProfileMember = {
  accountId: '22222222-2222-4222-8222-222222222222',
  email: 'viewer@example.test',
  name: 'Ben Viewer',
  role: 'viewer',
  grantedAt: '2026-12-02T10:00:00.000Z',
};

const RECORDER_MEMBER: ProfileMember = {
  accountId: '33333333-3333-4333-8333-333333333333',
  email: 'recorder@example.test',
  name: 'Chidi Recorder',
  role: 'recorder',
  grantedAt: '2026-12-03T10:00:00.000Z',
};

const INVITATION: ProfileInvitation = {
  id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  email: 'carer@example.test',
  role: 'viewer',
  expiresAt: '2026-12-20T10:00:00.000Z',
  createdAt: '2026-12-13T10:00:00.000Z',
};

function setProfile(profile: PatientProfile | null) {
  mocks.auth = {
    ...mocks.auth,
    activeProfile: profile as unknown as typeof mocks.auth.activeProfile,
  };
}

beforeEach(() => {
  mocks.auth = {
    user: {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Amina Owner',
      email: 'owner@example.test',
    },
    activeProfile: OWNER_PROFILE as unknown as typeof mocks.auth.activeProfile,
    refreshProfiles: vi.fn().mockResolvedValue([OWNER_PROFILE]),
    logout: vi.fn(),
    acceptInvitation: vi.fn(),
  };

  mocks.listMembers.mockReset();
  mocks.listInvitations.mockReset();
  mocks.inviteMember.mockReset();
  mocks.revokeInvitation.mockReset();
  mocks.updateMemberRole.mockReset();
  mocks.removeMember.mockReset();

  mocks.listMembers.mockResolvedValue({ members: [OWNER_MEMBER] });
  mocks.listInvitations.mockResolvedValue({ invitations: [] });
  mocks.inviteMember.mockResolvedValue({
    invitation: { ...INVITATION, email: 'new@example.test', role: 'recorder' },
    token: '22222222-2222-4222-8222-222222222222',
  });
});

describe('profile access management', () => {
  it('lets the owner invite a member and shows the one-time code', async () => {
    mocks.listMembers.mockResolvedValue({
      members: [OWNER_MEMBER, VIEWER_MEMBER],
    });

    render(<Settings />);

    expect(await screen.findByText('Ben Viewer')).toBeTruthy();
    expect(screen.getByText('Amina Owner (you)')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Invited email address'), {
      target: { value: 'new@example.test' },
    });
    fireEvent.change(screen.getByLabelText('Invitation role'), {
      target: { value: 'recorder' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create invitation' }));

    await waitFor(() =>
      expect(mocks.inviteMember).toHaveBeenCalledWith(
        OWNER_PROFILE.id,
        'new@example.test',
        'recorder'
      )
    );

    expect((await screen.findByTestId('invitation-token')).textContent).toContain(
      '22222222-2222-4222-8222-222222222222'
    );
  });

  it('lets the owner change a role, cancel an invitation and remove a member', async () => {
    mocks.listMembers.mockResolvedValue({
      members: [OWNER_MEMBER, VIEWER_MEMBER, RECORDER_MEMBER],
    });
    mocks.listInvitations.mockResolvedValue({ invitations: [INVITATION] });
    mocks.updateMemberRole.mockResolvedValue({
      member: { ...VIEWER_MEMBER, role: 'recorder' },
    });
    mocks.revokeInvitation.mockResolvedValue(undefined);
    mocks.removeMember.mockResolvedValue(undefined);

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);

    render(<Settings />);

    expect(await screen.findByText('Chidi Recorder')).toBeTruthy();
    expect(screen.getByText('carer@example.test')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Role for Ben Viewer'), {
      target: { value: 'recorder' },
    });

    await waitFor(() =>
      expect(mocks.updateMemberRole).toHaveBeenCalledWith(
        OWNER_PROFILE.id,
        VIEWER_MEMBER.accountId,
        'recorder'
      )
    );
    expect(
      (screen.getByLabelText('Role for Ben Viewer') as HTMLSelectElement).value
    ).toBe('recorder');

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Cancel invitation for carer@example.test',
      })
    );

    await waitFor(() =>
      expect(mocks.revokeInvitation).toHaveBeenCalledWith(
        OWNER_PROFILE.id,
        INVITATION.id
      )
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Remove Chidi Recorder' })
    );

    await waitFor(() =>
      expect(mocks.removeMember).toHaveBeenCalledWith(
        OWNER_PROFILE.id,
        RECORDER_MEMBER.accountId
      )
    );
    expect(confirm).toHaveBeenCalled();
  });

  it('clears a one-time invitation code when the active profile changes', async () => {
    const { rerender } = render(<Settings />);

    expect(await screen.findByText('Amina Owner (you)')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Invited email address'), {
      target: { value: 'new@example.test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create invitation' }));

    expect(await screen.findByTestId('invitation-token')).toBeTruthy();

    setProfile(SECOND_PROFILE);
    rerender(<Settings />);

    await waitFor(() =>
      expect(screen.queryByTestId('invitation-token')).toBeNull()
    );
    expect(
      (screen.getByLabelText('Invited email address') as HTMLInputElement).value
    ).toBe('');
    expect(
      (screen.getByLabelText('Invitation role') as HTMLSelectElement).value
    ).toBe('viewer');
  });

  it('ignores an invitation that resolves after switching to another owned profile', async () => {
    let resolveInvite!: (value: {
      invitation: ProfileInvitation;
      token: string;
    }) => void;

    mocks.inviteMember.mockReturnValue(
      new Promise((resolve) => {
        resolveInvite = resolve;
      })
    );
    mocks.listMembers.mockImplementation((profileId: string) =>
      Promise.resolve({
        members:
          profileId === SECOND_PROFILE.id
            ? [OWNER_MEMBER, RECORDER_MEMBER]
            : [OWNER_MEMBER, VIEWER_MEMBER],
      })
    );

    const { rerender } = render(<Settings />);
    expect(await screen.findByText('Ben Viewer')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Invited email address'), {
      target: { value: 'late@example.test' },
    });
    fireEvent.change(screen.getByLabelText('Invitation role'), {
      target: { value: 'recorder' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create invitation' }));

    // Switch while A's invitation request is still in flight.
    setProfile(SECOND_PROFILE);
    rerender(<Settings />);

    expect(await screen.findByText('Chidi Recorder')).toBeTruthy();
    expect(screen.queryByText('Ben Viewer')).toBeNull();
    expect(
      (screen.getByLabelText('Invitation role') as HTMLSelectElement).value
    ).toBe('viewer');
    expect(
      screen
        .getByRole('button', { name: 'Create invitation' })
        .hasAttribute('disabled')
    ).toBe(false);

    await act(async () => {
      resolveInvite({
        invitation: {
          ...INVITATION,
          email: 'late@example.test',
          role: 'recorder',
        },
        token: 'late-invitation-token-from-profile-a',
      });
    });

    // Profile B keeps its own members, controls and safest default role.
    expect(screen.queryByTestId('invitation-token')).toBeNull();
    expect(screen.getByText('Chidi Recorder')).toBeTruthy();
    expect(screen.queryByText('Ben Viewer')).toBeNull();
    expect(
      (screen.getByLabelText('Invitation role') as HTMLSelectElement).value
    ).toBe('viewer');

    fireEvent.change(screen.getByLabelText('Role for Chidi Recorder'), {
      target: { value: 'viewer' },
    });

    await waitFor(() =>
      expect(mocks.updateMemberRole).toHaveBeenCalledWith(
        SECOND_PROFILE.id,
        RECORDER_MEMBER.accountId,
        'viewer'
      )
    );
  });

  it('does not apply a previous profile role change to the current member list', async () => {
    let resolveRoleChange!: (value: { member: ProfileMember }) => void;

    mocks.listMembers.mockImplementation((profileId: string) =>
      Promise.resolve({
        members:
          profileId === SECOND_PROFILE.id
            ? [OWNER_MEMBER, VIEWER_MEMBER, RECORDER_MEMBER]
            : [OWNER_MEMBER, VIEWER_MEMBER],
      })
    );
    mocks.updateMemberRole.mockReturnValue(
      new Promise((resolve) => {
        resolveRoleChange = resolve;
      })
    );

    const { rerender } = render(<Settings />);
    expect(await screen.findByText('Ben Viewer')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Role for Ben Viewer'), {
      target: { value: 'recorder' },
    });

    setProfile(SECOND_PROFILE);
    rerender(<Settings />);

    expect(await screen.findByText('Chidi Recorder')).toBeTruthy();
    expect(
      (screen.getByLabelText('Role for Ben Viewer') as HTMLSelectElement).value
    ).toBe('viewer');

    await act(async () => {
      resolveRoleChange({ member: { ...VIEWER_MEMBER, role: 'recorder' } });
    });

    // The late result belonged to profile A and must not upgrade Ben on B.
    expect(
      (screen.getByLabelText('Role for Ben Viewer') as HTMLSelectElement).value
    ).toBe('viewer');
    expect(screen.getByText('Chidi Recorder')).toBeTruthy();
  });

  it('does not remove a member from the current profile when an older removal resolves', async () => {
    let resolveRemoval!: () => void;

    mocks.listMembers.mockImplementation((profileId: string) =>
      Promise.resolve({
        members:
          profileId === SECOND_PROFILE.id
            ? [OWNER_MEMBER, VIEWER_MEMBER]
            : [OWNER_MEMBER, VIEWER_MEMBER],
      })
    );
    mocks.removeMember.mockReturnValue(
      new Promise<void>((resolve) => {
        resolveRemoval = resolve;
      })
    );

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { rerender } = render(<Settings />);
    expect(await screen.findByText('Ben Viewer')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Remove Ben Viewer' }));
    expect(confirm).toHaveBeenCalled();

    setProfile(SECOND_PROFILE);
    rerender(<Settings />);

    expect(await screen.findByText('Ben Viewer')).toBeTruthy();
    const callsBefore = mocks.listMembers.mock.calls.filter(
      ([profileId]) => profileId === SECOND_PROFILE.id
    ).length;

    await act(async () => {
      resolveRemoval();
    });

    // The old removal must neither delete Ben from B nor trigger a reload of B.
    expect(screen.getByText('Ben Viewer')).toBeTruthy();
    expect(
      mocks.listMembers.mock.calls.filter(
        ([profileId]) => profileId === SECOND_PROFILE.id
      ).length
    ).toBe(callsBefore);
  });

  it('shows viewers a read-only explanation without owner controls', async () => {
    setProfile(VIEWER_PROFILE);

    render(<Settings />);

    expect(
      await screen.findByText(/Only the profile owner can invite people/)
    ).toBeTruthy();
    expect(
      screen.getByText('You can read the dashboard, history and reports.')
    ).toBeTruthy();
    expect(screen.queryByText('People with access')).toBeNull();
    expect(screen.queryByLabelText('Invited email address')).toBeNull();
    expect(screen.getByLabelText('Invitation code')).toBeTruthy();
    expect(mocks.listMembers).not.toHaveBeenCalled();
    expect(mocks.listInvitations).not.toHaveBeenCalled();
  });

  it('clears the previous profile members immediately when the active profile changes', async () => {
    mocks.listMembers.mockResolvedValue({
      members: [OWNER_MEMBER, VIEWER_MEMBER],
    });

    const { rerender } = render(<Settings />);
    expect(await screen.findByText('Ben Viewer')).toBeTruthy();

    let resolveSecond!: (value: { members: ProfileMember[] }) => void;
    mocks.listMembers.mockReturnValue(
      new Promise((resolve) => {
        resolveSecond = resolve;
      })
    );
    mocks.listInvitations.mockResolvedValue({ invitations: [] });

    setProfile(SECOND_PROFILE);
    rerender(<Settings />);

    expect(screen.queryByText('Ben Viewer')).toBeNull();
    await waitFor(() => expect(screen.getByText('Loading access...')).toBeTruthy());

    await act(async () => {
      resolveSecond({ members: [{ ...RECORDER_MEMBER, name: 'Chidi Recorder' }] });
    });

    expect(await screen.findByText('Chidi Recorder')).toBeTruthy();
    expect(screen.queryByText('Ben Viewer')).toBeNull();
  });

  it('shows the server reason when an invitation cannot be created', async () => {
    mocks.inviteMember.mockRejectedValue(
      new ApiError(
        409,
        'An invitation for this email is already outstanding',
        'invitation_exists'
      )
    );

    render(<Settings />);
    await screen.findByText('Amina Owner (you)');

    fireEvent.change(screen.getByLabelText('Invited email address'), {
      target: { value: 'viewer@example.test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create invitation' }));

    expect((await screen.findByRole('alert')).textContent).toContain(
      'An invitation for this email is already outstanding'
      );
  });
});
