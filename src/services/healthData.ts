// services/healthData.ts
import { UserVital } from '../types';
import { api } from './api';
import { OfflineManager } from './offlineManager';

export const healthDataService = {
  // Get all vitals for a user within a date range
  getVitals: async (userId: string, startDate?: string, endDate?: string): Promise<UserVital[]> => {
    try {
      // If offline, return locally stored data
      if (!OfflineManager.isOnline()) {
        const localVitals = OfflineManager.getLocalVitals();
        console.warn('App is offline. Returning locally stored data.');
        return localVitals;
      }

      const response = await api.getVitals(userId, startDate, endDate);

      // Update local data with fresh server data
      // Note: This is simplified - in a real app you'd want to merge data properly
      return response;
    } catch (error) {
      console.error('Error fetching vitals:', error);

      // If there's a network error, try using local data
      if (!OfflineManager.isOnline()) {
        return OfflineManager.getLocalVitals();
      }

      throw error;
    }
  },

  // Add a new vital record
  addVital: async (vitalData: Omit<UserVital, 'id'>): Promise<UserVital> => {
    try {
      // If offline, store locally and queue for later sync
      if (!OfflineManager.isOnline()) {
        const id = await OfflineManager.storeLocalVital(vitalData);
        OfflineManager.addPendingVital(vitalData);
        console.warn('App is offline. Vital stored locally and queued for sync.');

        // Return the local vital as a temporary record
        return { ...vitalData, id } as UserVital;
      }

      const response = await api.addVital(vitalData);
      return response;
    } catch (error) {
      console.error('Error adding vital:', error);

      // If there's a network error, store offline
      if (!OfflineManager.isOnline()) {
        const id = await OfflineManager.storeLocalVital(vitalData);
        OfflineManager.addPendingVital(vitalData);
        console.warn('App is offline. Vital stored locally and queued for sync.');

        return { ...vitalData, id } as UserVital;
      }

      throw error;
    }
  },

  // Update an existing vital record
  updateVital: async (id: string, vitalData: Partial<UserVital>): Promise<UserVital> => {
    try {
      const response = await api.updateVital(id, vitalData);
      return response;
    } catch (error) {
      console.error('Error updating vital:', error);
      throw error;
    }
  },

  // Delete a vital record
  deleteVital: async (id: string): Promise<boolean> => {
    try {
      const response = await api.deleteVital(id);
      return response;
    } catch (error) {
      console.error('Error deleting vital:', error);
      throw error;
    }
  },

  // Calculate averages for reporting
  getVitalAverages: (vitals: UserVital[]) => {
    if (vitals.length === 0) {
      return {
        avgBpSystolic: null,
        avgBpDiastolic: null,
        avgGlucose: null,
        avgSleepHours: null,
        mealCount: 0
      };
    }

    // Calculate averages
    const bpSystolicValues = vitals
      .map(v => v.bpSystolic)
      .filter((v): v is number => typeof v === 'number');

    const bpDiastolicValues = vitals
      .map(v => v.bpDiastolic)
      .filter((v): v is number => typeof v === 'number');

    const glucoseValues = vitals
      .map(v => v.glucose)
      .filter((v): v is number => typeof v === 'number');

    const sleepValues = vitals
      .map(v => v.sleepHours)
      .filter((v): v is number => typeof v === 'number');

    const mealCount = vitals.filter(v => v.mealType).length;

    return {
      avgBpSystolic: bpSystolicValues.length > 0
        ? bpSystolicValues.reduce((sum, val) => sum + val, 0) / bpSystolicValues.length
        : null,
      avgBpDiastolic: bpDiastolicValues.length > 0
        ? bpDiastolicValues.reduce((sum, val) => sum + val, 0) / bpDiastolicValues.length
        : null,
      avgGlucose: glucoseValues.length > 0
        ? glucoseValues.reduce((sum, val) => sum + val, 0) / glucoseValues.length
        : null,
      avgSleepHours: sleepValues.length > 0
        ? sleepValues.reduce((sum, val) => sum + val, 0) / sleepValues.length
        : null,
      mealCount
    };
  }
};