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

export interface Observation {
  id: string;
  profileId: string;
  authorAccountId: string;
  authorName: string;
  kind: ObservationKind;
  measuredAt: string;
  notes: string | null;
  bpSystolic: number | null;
  bpDiastolic: number | null;
  pulse: number | null;
  glucose: number | null;
  glucoseMealContext: string | null;
  temperatureCelsius: number | null;
  sleepQuality: number | null;
  clientObservationId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ObservationInput {
  kind: ObservationKind;
  measuredAt: string;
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
