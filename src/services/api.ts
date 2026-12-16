import {
  AuthUser,
  Observation,
  ObservationInput,
  PatientProfile,
  ProfileInvitation,
  ProfileMember,
  ProfileRole,
  ReportRange,
} from '../types';

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5001/api';

const TOKEN_KEY = 'token';
const USER_KEY = 'user';

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  auth?: boolean;
}

interface ReportResponse {
  profile: { id: string; displayName: string };
  role: ProfileRole;
  range: ReportRange;
  summary: {
    total: number;
    counts: Record<string, number>;
    averages: Record<string, number | null>;
  };
  observations: Observation[];
}

const PROFILE_PATH =
  /^\/profiles\/([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})(?:\/|$)/i;

function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

function clearExpiredSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  window.dispatchEvent(new Event('auth:expired'));
}

function currentAccountId(): string | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    if (!raw) return null;
    const user = JSON.parse(raw) as { id?: unknown };
    return typeof user.id === 'string' ? user.id : null;
  } catch {
    return null;
  }
}

/**
 * Access can change while a session is still valid. A profile-scoped 404 means
 * the membership is gone; a 403 means the current role no longer allows the
 * action. Tell the auth context so it re-reads memberships and clears any
 * screens or cached readings that are no longer valid.
 */
function notifyProfileAccessChange(
  eventName: 'profile:access-revoked' | 'profile:permissions-changed',
  path: string
) {
  if (typeof window === 'undefined') return;

  const accountId = currentAccountId();
  const match = PROFILE_PATH.exec(path);
  if (!accountId || !match) return;

  window.dispatchEvent(
    new CustomEvent(eventName, {
      detail: { accountId, profileId: match[1] },
    })
  );
}

async function request<T>(
  path: string,
  { method = 'GET', body, auth = true }: RequestOptions = {}
): Promise<T> {
  const token = auth ? getToken() : null;
  const headers: Record<string, string> = {};

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Check your connection.', 'network_error');
  }

  if (response.status === 401 && token) {
    clearExpiredSession();
  }

  if (!response.ok) {
    let message = 'Request failed';
    let code: string | undefined;
    try {
      const payload = await response.json();
      message = payload.message || message;
      code = payload.code;
    } catch {
      // The server did not return JSON; keep the generic message.
    }

    if (response.status === 404 && code === 'profile_not_found') {
      notifyProfileAccessChange('profile:access-revoked', path);
    } else if (response.status === 403) {
      notifyProfileAccessChange('profile:permissions-changed', path);
    }

    throw new ApiError(response.status, message, code);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return response.json() as Promise<T>;
}

function observationQuery(range: {
  startDate?: string;
  endDate?: string;
  kind?: string;
  limit?: number;
  cursor?: string;
}): string {
  const params = new URLSearchParams();
  if (range.startDate) params.set('startDate', range.startDate);
  if (range.endDate) params.set('endDate', range.endDate);
  if (range.kind) params.set('kind', range.kind);
  if (range.limit !== undefined) params.set('limit', String(range.limit));
  if (range.cursor) params.set('cursor', range.cursor);
  const query = params.toString();
  return query ? `?${query}` : '';
}

export interface ObservationListResponse {
  observations: Observation[];
  pagination?: {
    limit: number;
    hasMore: boolean;
    nextCursor: string | null;
  };
}

export const api = {
  login: (email: string, password: string) =>
    request<{
      token: string;
      expiresAt: string;
      user: AuthUser;
      profiles: PatientProfile[];
    }>('/auth/login', {
      method: 'POST',
      body: { email, password },
      auth: false,
    }),

  me: () => request<{ user: AuthUser; profiles: PatientProfile[] }>('/auth/me'),

  logout: () => request<{ success: boolean }>('/auth/logout', { method: 'POST' }),

  listProfiles: () => request<{ profiles: PatientProfile[] }>('/profiles'),

  createProfile: (displayName: string) =>
    request<{ profile: PatientProfile }>('/profiles', {
      method: 'POST',
      body: { displayName },
    }),

  listObservations: (
    profileId: string,
    range: {
      startDate?: string;
      endDate?: string;
      kind?: string;
      limit?: number;
      cursor?: string;
    } = {}
  ) =>
    request<ObservationListResponse>(
      `/profiles/${profileId}/observations${observationQuery(range)}`
    ),

  getObservation: (profileId: string, observationId: string) =>
    request<{ observation: Observation }>(
      `/profiles/${profileId}/observations/${observationId}`
    ),

  createObservation: (profileId: string, input: ObservationInput) =>
    request<{ observation: Observation }>(`/profiles/${profileId}/observations`, {
      method: 'POST',
      body: input,
    }),

  updateObservation: (
    profileId: string,
    observationId: string,
    input: ObservationInput,
    options: { expectedVersion?: number } = {}
  ) => {
    const query =
      options.expectedVersion === undefined
        ? ''
        : `?expectedVersion=${options.expectedVersion}`;
    return request<{ observation: Observation }>(
      `/profiles/${profileId}/observations/${observationId}${query}`,
      { method: 'PUT', body: input }
    );
  },

  deleteObservation: (profileId: string, observationId: string) =>
    request<void>(`/profiles/${profileId}/observations/${observationId}`, {
      method: 'DELETE',
    }),

  getReport: (profileId: string, range: { startDate?: string; endDate?: string }) =>
    request<ReportResponse>(
      `/profiles/${profileId}/reports${observationQuery(range)}`
    ),

  listMembers: (profileId: string) =>
    request<{ members: ProfileMember[] }>(`/profiles/${profileId}/members`),

  inviteMember: (
    profileId: string,
    email: string,
    role: Exclude<ProfileRole, 'owner'> = 'viewer'
  ) =>
    request<{ invitation: ProfileInvitation; token: string }>(
      `/profiles/${profileId}/members/invitations`,
      { method: 'POST', body: { email, role } }
    ),

  listInvitations: (profileId: string) =>
    request<{ invitations: ProfileInvitation[] }>(
      `/profiles/${profileId}/members/invitations`
    ),

  revokeInvitation: (profileId: string, invitationId: string) =>
    request<void>(`/profiles/${profileId}/members/invitations/${invitationId}`, {
      method: 'DELETE',
    }),

  updateMemberRole: (
    profileId: string,
    accountId: string,
    role: Exclude<ProfileRole, 'owner'>
  ) =>
    request<{ member: ProfileMember }>(
      `/profiles/${profileId}/members/${accountId}`,
      { method: 'PATCH', body: { role } }
    ),

  removeMember: (profileId: string, accountId: string) =>
    request<void>(`/profiles/${profileId}/members/${accountId}`, {
      method: 'DELETE',
    }),

  acceptInvitation: (token: string) =>
    request<{ profile: PatientProfile }>('/invitations/accept', {
      method: 'POST',
      body: { token },
    }),
};
