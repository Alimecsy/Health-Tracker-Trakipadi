import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { api } from '../services/api';
import { healthDataService } from '../services/healthData';
import { OfflineManager } from '../services/offlineManager';
import { AuthUser, PatientProfile } from '../types';

const TOKEN_KEY = 'token';
const USER_KEY = 'user';
const activeProfileKey = (accountId: string) => `activeProfile:${accountId}`;

export interface InvitationAcceptance {
  profile: PatientProfile;
  /** False when a successful post-acceptance refresh no longer includes the profile. */
  isMember: boolean;
}

interface AuthContextType {
  user: AuthUser | null;
  profiles: PatientProfile[];
  activeProfile: PatientProfile | null;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  setActiveProfile: (profileId: string) => void;
  refreshProfiles: () => Promise<PatientProfile[]>;
  createProfile: (displayName: string) => Promise<PatientProfile>;
  acceptInvitation: (token: string) => Promise<InvitationAcceptance>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function pickActiveProfileId(
  accountId: string,
  profiles: PatientProfile[],
  preferredId?: string | null
): string | null {
  const stored = preferredId ?? localStorage.getItem(activeProfileKey(accountId));
  const match = profiles.find((profile) => profile.id === stored) ?? profiles[0] ?? null;

  if (match) {
    localStorage.setItem(activeProfileKey(accountId), match.id);
    return match.id;
  }

  localStorage.removeItem(activeProfileKey(accountId));
  return null;
}

function keepOnlyCurrentProfiles(accountId: string, profiles: PatientProfile[]) {
  // Cached readings for a revoked profile must not survive on the device.
  OfflineManager.retainCachedProfiles(
    accountId,
    profiles.map((profile) => profile.id)
  );
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [profiles, setProfiles] = useState<PatientProfile[]>([]);
  const [activeProfileId, setActiveProfileId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(() => Boolean(localStorage.getItem(TOKEN_KEY)));

  const applySession = useCallback(
    (nextUser: AuthUser, nextProfiles: PatientProfile[], preferredProfileId?: string | null) => {
      localStorage.setItem(USER_KEY, JSON.stringify(nextUser));
      keepOnlyCurrentProfiles(nextUser.id, nextProfiles);
      setUser(nextUser);
      setProfiles(nextProfiles);
      setActiveProfileId(pickActiveProfileId(nextUser.id, nextProfiles, preferredProfileId));
    },
    []
  );

  // Validate any stored token against the server once at start-up.
  useEffect(() => {
    const token = localStorage.getItem(TOKEN_KEY);
    if (!token) {
      return;
    }

    let cancelled = false;

    api
      .me()
      .then(({ user: currentUser, profiles: currentProfiles }) => {
        if (!cancelled) applySession(currentUser, currentProfiles);
      })
      .catch(() => {
        if (!cancelled) {
          localStorage.removeItem(TOKEN_KEY);
          localStorage.removeItem(USER_KEY);
          setUser(null);
          setProfiles([]);
          setActiveProfileId(null);
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [applySession]);

  useEffect(() => {
    const handleExpired = () => {
      setUser(null);
      setProfiles([]);
      setActiveProfileId(null);
    };

    window.addEventListener('auth:expired', handleExpired);
    return () => window.removeEventListener('auth:expired', handleExpired);
  }, []);

  // A profile-scoped 404 means membership was revoked after sign-in.
  useEffect(() => {
    const handleRevoked = (event: Event) => {
      const detail = (
        event as CustomEvent<{ accountId: string; profileId: string }>
      ).detail;
      if (!detail || !user || detail.accountId !== user.id) return;

      OfflineManager.removeCachedProfile(detail.accountId, detail.profileId);

      setProfiles((current) => {
        const next = current.filter((profile) => profile.id !== detail.profileId);
        setActiveProfileId((activeId) =>
          pickActiveProfileId(
            user.id,
            next,
            activeId === detail.profileId ? null : activeId
          )
        );
        return next;
      });
    };

    window.addEventListener('profile:access-revoked', handleRevoked);
    return () => window.removeEventListener('profile:access-revoked', handleRevoked);
  }, [user]);

  const refreshProfiles = useCallback(async (): Promise<PatientProfile[]> => {
    const { profiles: freshProfiles } = await api.listProfiles();
    if (user) keepOnlyCurrentProfiles(user.id, freshProfiles);
    setProfiles(freshProfiles);

    if (user) {
      setActiveProfileId((current) =>
        pickActiveProfileId(user.id, freshProfiles, current)
      );
    }

    return freshProfiles;
  }, [user]);

  // A downgrade does not revoke the session, but it does change what the
  // screen may show. Re-read memberships whenever the API reports that the
  // current role is no longer sufficient.
  useEffect(() => {
    const handlePermissionsChanged = (event: Event) => {
      const detail = (
        event as CustomEvent<{ accountId: string; profileId: string }>
      ).detail;
      if (!detail || !user || detail.accountId !== user.id) return;

      void refreshProfiles().catch(() => {
        // Keep the last known role until the next successful refresh.
      });
    };

    window.addEventListener('profile:permissions-changed', handlePermissionsChanged);
    return () =>
      window.removeEventListener('profile:permissions-changed', handlePermissionsChanged);
  }, [user, refreshProfiles]);

  // Apply every successful membership refresh, even when the queue is empty.
  // Uploading queued readings happens only after re-reading current roles.
  useEffect(() => {
    if (!user) return;

    let cancelled = false;

    const runSync = async () => {
      try {
        const result = await healthDataService.syncPending(user.id);
        if (cancelled) return;

        keepOnlyCurrentProfiles(user.id, result.profiles);
        setProfiles(result.profiles);
        setActiveProfileId((current) =>
          pickActiveProfileId(user.id, result.profiles, current)
        );

        // Today's list must show uploads and role changes as soon as a
        // reconnect sync finishes, without a manual reload.
        window.dispatchEvent(new Event('health:sync-complete'));
      } catch {
        // Offline or session expired: keep the queue and try again on reconnect.
      }
    };

    if (navigator.onLine) void runSync();
    window.addEventListener('online', runSync);

    return () => {
      cancelled = true;
      window.removeEventListener('online', runSync);
    };
  }, [user]);

  const login = async (email: string, password: string): Promise<void> => {
    const response = await api.login(email, password);
    localStorage.setItem(TOKEN_KEY, response.token);
    applySession(response.user, response.profiles);
  };

  const logout = async (): Promise<void> => {
    const accountId = user?.id;

    try {
      await api.logout();
    } catch {
      // Local sign-out still proceeds if the server is unreachable.
    }

    if (accountId) {
      // Remove this account's cached readings; queued writes stay scoped to it.
      OfflineManager.clearCachedObservations(accountId);
      localStorage.removeItem(activeProfileKey(accountId));
    }

    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    setUser(null);
    setProfiles([]);
    setActiveProfileId(null);
  };

  const setActiveProfile = (profileId: string) => {
    const profile = profiles.find((item) => item.id === profileId);
    if (!profile || !user) return;

    localStorage.setItem(activeProfileKey(user.id), profile.id);
    setActiveProfileId(profile.id);
  };

  const acceptInvitation = useCallback(
    async (token: string): Promise<InvitationAcceptance> => {
      const { profile } = await api.acceptInvitation(token);

      let nextProfiles: PatientProfile[];
      let isMember: boolean;

      try {
        // A successful server list is authoritative. The owner may have
        // removed access between acceptance and this refresh, so do not put
        // the joined profile back into a list that deliberately omits it.
        const { profiles: freshProfiles } = await api.listProfiles();
        nextProfiles = freshProfiles;
        isMember = freshProfiles.some((item) => item.id === profile.id);
      } catch {
        // Only a transient refresh failure falls back to the acceptance
        // result. The invitation is already consumed, so keep it visible.
        nextProfiles = [
          ...profiles.filter((item) => item.id !== profile.id),
          profile,
        ];
        isMember = true;
      }

      if (user) {
        keepOnlyCurrentProfiles(user.id, nextProfiles);
        if (isMember) localStorage.setItem(activeProfileKey(user.id), profile.id);
      }

      setProfiles(nextProfiles);
      setActiveProfileId((current) => {
        if (isMember) return profile.id;
        return user ? pickActiveProfileId(user.id, nextProfiles, current) : null;
      });

      return { profile, isMember };
    },
    [profiles, user]
  );

  const createProfile = async (displayName: string): Promise<PatientProfile> => {
    const { profile } = await api.createProfile(displayName);

    setProfiles((current) => [...current, profile]);
    if (user) localStorage.setItem(activeProfileKey(user.id), profile.id);
    setActiveProfileId(profile.id);

    return profile;
  };

  const activeProfile = useMemo(
    () => profiles.find((profile) => profile.id === activeProfileId) ?? null,
    [profiles, activeProfileId]
  );

  const value = {
    user,
    profiles,
    activeProfile,
    isLoading,
    login,
    logout,
    setActiveProfile,
    refreshProfiles,
    createProfile,
    acceptInvitation,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
