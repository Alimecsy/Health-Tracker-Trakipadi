export interface UserVital {
  id: string;
  userId: string;
  date: string; // ISO string
  bpSystolic?: number;
  bpDiastolic?: number;
  glucose?: number;
  sleepHours?: number;
  appetite?: 'poor' | 'fair' | 'good' | 'excellent';
  mealType?: 'breakfast' | 'lunch' | 'dinner' | 'snack';
  notes?: string;
}

export interface User {
  id: string;
  name: string;
  email: string;
  avatar?: string;
  createdAt: string;
}

export interface ReportRange {
  startDate: string; // ISO string
  endDate: string; // ISO string
}