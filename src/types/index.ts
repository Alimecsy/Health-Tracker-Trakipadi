export type ProfileRole = 'owner' | 'recorder' | 'viewer';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
}

export interface PatientProfile {
  id: string;
  displayName: string;
  role: ProfileRole;
}

export type ObservationKind =
  | 'blood_pressure'
  | 'glucose'
  | 'temperature'
  | 'sleep_quality';

export type ObservationSyncState = 'saved' | 'pending' | 'failed';

export interface Observation {
  id: string;
  profileId: string;
  authorAccountId: string;
  authorName: string;
  kind: ObservationKind;
  measuredAt: string;
  /** Sleep only: the local morning this night's sleep belongs to. */
  wakingDate: string | null;
  notes: string | null;
  bpSystolic: number | null;
  bpDiastolic: number | null;
  pulse: number | null;
  glucose: number | null;
  glucoseMealContext: string | null;
  temperatureCelsius: number | null;
  sleepQuality: number | null;
  clientObservationId: string | null;
  /** Optimistic concurrency version returned by the API. */
  version?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ObservationInput {
  kind: ObservationKind;
  measuredAt: string;
  /** Required for sleep_quality, rejected for every other kind. */
  wakingDate?: string;
  notes?: string | null;
  bpSystolic?: number;
  bpDiastolic?: number;
  pulse?: number | null;
  glucose?: number;
  glucoseMealContext?: string | null;
  temperatureCelsius?: number;
  sleepQuality?: number;
  clientObservationId?: string;
}

export interface ProfileMember {
  accountId: string;
  email: string;
  name: string;
  role: ProfileRole;
  grantedAt: string;
}

export interface ProfileInvitation {
  id: string;
  email: string;
  role: Exclude<ProfileRole, 'owner'>;
  expiresAt: string;
  createdAt: string;
}

export interface ReportRange {
  startDate: string | null;
  endDate: string | null;
}
