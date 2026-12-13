import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JoinProfileForm } from './JoinProfileForm';
import { ApiError } from '../services/api';

const mocks = vi.hoisted(() => ({
  acceptInvitation: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ acceptInvitation: mocks.acceptInvitation }),
}));

vi.mock('react-hot-toast', () => ({
  toast: {
    success: mocks.success,
    error: mocks.error,
  },
}));

const VALID_CODE = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
  mocks.acceptInvitation.mockReset();
  mocks.success.mockReset();
  mocks.error.mockReset();
});

describe('invitation acceptance', () => {
  it('joins the profile and clears the single-use code', async () => {
    mocks.acceptInvitation.mockResolvedValue({
      profile: {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        displayName: 'Margaret Example',
        role: 'viewer',
      },
      isMember: true,
    });

    render(<JoinProfileForm />);

    fireEvent.change(screen.getByLabelText('Invitation code'), {
      target: { value: VALID_CODE },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Join profile' }));

    await waitFor(() =>
      expect(mocks.acceptInvitation).toHaveBeenCalledWith(VALID_CODE)
    );

    expect(
      await screen.findByText(/You now have access to Margaret Example/)
    ).toBeTruthy();
    expect((screen.getByLabelText('Invitation code') as HTMLInputElement).value).toBe('');
  });

  it('explains when access changed immediately after acceptance', async () => {
    mocks.acceptInvitation.mockResolvedValue({
      profile: {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        displayName: 'Margaret Example',
        role: 'viewer',
      },
      isMember: false,
    });

    render(<JoinProfileForm />);

    fireEvent.change(screen.getByLabelText('Invitation code'), {
      target: { value: VALID_CODE },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Join profile' }));

    expect(
      await screen.findByText(
        /Your invitation was accepted, but access to Margaret Example changed/
      )
    ).toBeTruthy();
    expect((screen.getByLabelText('Invitation code') as HTMLInputElement).value).toBe('');
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it('explains an expired invitation', async () => {
    mocks.acceptInvitation.mockRejectedValue(
      new ApiError(410, 'Invitation has expired', 'invitation_expired')
    );

    render(<JoinProfileForm />);

    fireEvent.change(screen.getByLabelText('Invitation code'), {
      target: { value: VALID_CODE },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Join profile' }));

    expect((await screen.findByRole('alert')).textContent).toContain(
      'That invitation has expired. Ask the profile owner for a new code.'
      );
  });

  it('refuses a forwarded code used by the wrong signed-in account', async () => {
    mocks.acceptInvitation.mockRejectedValue(
      new ApiError(
        403,
        'This invitation was issued to a different email address',
        'invitation_email_mismatch'
      )
    );

    render(<JoinProfileForm />);

    fireEvent.change(screen.getByLabelText('Invitation code'), {
      target: { value: VALID_CODE },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Join profile' }));

    expect((await screen.findByRole('alert')).textContent).toContain(
      'This invitation was issued to a different email address. Sign in with the invited account.'
      );
  });

  it('does not send an incomplete code to the server', async () => {
    render(<JoinProfileForm />);

    fireEvent.change(screen.getByLabelText('Invitation code'), {
      target: { value: 'short' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Join profile' }));

    expect((await screen.findByRole('alert')).textContent).toContain(
      'That invitation code looks incomplete.'
      );
    expect(mocks.acceptInvitation).not.toHaveBeenCalled();
  });
});
