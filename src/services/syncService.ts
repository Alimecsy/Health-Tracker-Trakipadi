// services/syncService.ts
import { OfflineManager } from './offlineManager';


export class SyncService {
  private static isSyncing: boolean = false;
  private static syncInterval: NodeJS.Timeout | null = null;

  // Start periodic synchronization
  static startSync(intervalMs: number = 300000) { // Default to sync every 5 minutes
    if (this.syncInterval) {
      clearInterval(this.syncInterval);
    }

    this.syncInterval = setInterval(() => {
      this.performSync();
    }, intervalMs);
  }

  // Stop synchronization
  static stopSync() {
    if (this.syncInterval) {
      clearInterval(this.syncInterval);
      this.syncInterval = null;
    }
  }

  // Perform a single sync operation
  static async performSync(): Promise<{ synced: number; failed: number }> {
    if (this.isSyncing) {
      console.log('Sync already in progress, skipping...');
      return { synced: 0, failed: 0 };
    }

    if (!OfflineManager.isOnline()) {
      console.log('Device is offline, skipping sync');
      return { synced: 0, failed: 0 };
    }

    this.isSyncing = true;
    let result = { synced: 0, failed: 0 };

    try {
      // Sync pending vitals
      result = await OfflineManager.syncPendingVitals();
      console.log(`Sync completed: ${result.synced} synced, ${result.failed} failed`);
    } catch (error) {
      console.error('Sync error:', error);
      result.failed = result.failed + OfflineManager.getPendingVitals().length;
    } finally {
      this.isSyncing = false;
    }

    return result;
  }

  // Force a sync operation immediately
  static async forceSync(): Promise<{ synced: number; failed: number }> {
    if (!OfflineManager.isOnline()) {
      console.log('Device is offline, cannot sync');
      return { synced: 0, failed: 0 };
    }

    return await this.performSync();
  }

  // Check if sync can occur (online and not already syncing)
  static canSync(): boolean {
    return OfflineManager.isOnline() && !this.isSyncing;
  }

  // Get sync status
  static getSyncStatus() {
    return {
      isOnline: OfflineManager.isOnline(),
      isSyncing: this.isSyncing,
      pendingCount: OfflineManager.getPendingVitals().length,
    };
  }
}