// services/offlineManager.ts
import { UserVital } from '../types';

const PENDING_VITALS_KEY = 'pending_vitals';
const LOCAL_VITALS_KEY = 'local_vitals';

interface PendingVital {
  id: string;
  vital: Omit<UserVital, 'id'>;
  timestamp: number;
}

export class OfflineManager {
  // Store vital data locally when offline
  static async storeLocalVital(vital: Omit<UserVital, 'id'>): Promise<string> {
    const id = `local_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const localVital = { ...vital, id };
    
    try {
      // Store in local storage
      const localVitals = this.getLocalVitals();
      localVitals.push(localVital);
      localStorage.setItem(LOCAL_VITALS_KEY, JSON.stringify(localVitals));
      
      return id;
    } catch (error) {
      console.error('Failed to store vital locally:', error);
      throw error;
    }
  }

  // Get locally stored vitals
  static getLocalVitals(): UserVital[] {
    try {
      const stored = localStorage.getItem(LOCAL_VITALS_KEY);
      return stored ? JSON.parse(stored) : [];
    } catch (error) {
      console.error('Failed to get local vitals:', error);
      return [];
    }
  }

  // Remove vital from local storage after successful sync
  static removeLocalVital(id: string) {
    try {
      const localVitals = this.getLocalVitals();
      const filtered = localVitals.filter(vital => vital.id !== id);
      localStorage.setItem(LOCAL_VITALS_KEY, JSON.stringify(filtered));
    } catch (error) {
      console.error('Failed to remove local vital:', error);
    }
  }

  // Add vital to pending sync queue
  static addPendingVital(vital: Omit<UserVital, 'id'>) {
    try {
      const pendingVitals = this.getPendingVitals();
      const pendingVital: PendingVital = {
        id: `pending_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        vital,
        timestamp: Date.now(),
      };
      pendingVitals.push(pendingVital);
      localStorage.setItem(PENDING_VITALS_KEY, JSON.stringify(pendingVitals));
    } catch (error) {
      console.error('Failed to add pending vital:', error);
    }
  }

  // Get pending vitals that need to be synced
  static getPendingVitals(): PendingVital[] {
    try {
      const stored = localStorage.getItem(PENDING_VITALS_KEY);
      return stored ? JSON.parse(stored) : [];
    } catch (error) {
      console.error('Failed to get pending vitals:', error);
      return [];
    }
  }

  // Remove pending vital after successful sync
  static removePendingVital(pendingId: string) {
    try {
      const pendingVitals = this.getPendingVitals();
      const filtered = pendingVitals.filter(vital => vital.id !== pendingId);
      localStorage.setItem(PENDING_VITALS_KEY, JSON.stringify(filtered));
    } catch (error) {
      console.error('Failed to remove pending vital:', error);
    }
  }

  // Clear all local data (for logout or reset)
  static clearLocalData() {
    try {
      localStorage.removeItem(LOCAL_VITALS_KEY);
      localStorage.removeItem(PENDING_VITALS_KEY);
    } catch (error) {
      console.error('Failed to clear local data:', error);
    }
  }

  // Check if device is online
  static isOnline(): boolean {
    return typeof navigator !== 'undefined' ? navigator.onLine : true;
  }

  // Sync all pending data when online
  static async syncPendingVitals(): Promise<{ synced: number; failed: number }> {
    const pendingVitals = this.getPendingVitals();
    let syncedCount = 0;
    let failedCount = 0;
    
    // Import the API dynamically to avoid circular dependencies
    const { healthDataService } = await import('./healthData');
    
    for (const pending of pendingVitals) {
      try {
        // Attempt to add the vital to the server
        await healthDataService.addVital(pending.vital);
        // Remove from pending queue on success
        this.removePendingVital(pending.id);
        syncedCount++;
      } catch (error) {
        console.error('Failed to sync pending vital:', error);
        failedCount++;
      }
    }
    
    return { synced: syncedCount, failed: failedCount };
  }

  // Initialize the offline manager and start sync if online
  static async initialize() {
    // If online, attempt to sync pending data
    if (this.isOnline()) {
      try {
        await this.syncPendingVitals();
      } catch (error) {
        console.error('Error during initial sync:', error);
      }
    }

    // Add online/offline event listeners
    if (typeof window !== 'undefined') {
      window.addEventListener('online', async () => {
        try {
          await this.syncPendingVitals();
        } catch (error) {
          console.error('Error syncing on reconnect:', error);
        }
      });
    }
  }
}