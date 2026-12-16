import React from 'react';
import { useAuth } from '../contexts/AuthContext';
import Navigation from './Navigation';
import { useLocation } from 'react-router-dom';
import { ProfileRole } from '../types';

const roleLabels: Record<ProfileRole, string> = {
  owner: 'Owner',
  recorder: 'Recorder',
  viewer: 'Viewer',
};

const roleStyles: Record<ProfileRole, string> = {
  owner: 'bg-blue-100 text-blue-700',
  recorder: 'bg-emerald-100 text-emerald-700',
  viewer: 'bg-gray-100 text-gray-700',
};

const Layout: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
  const { user, profiles, activeProfile, setActiveProfile } = useAuth();
  const location = useLocation();
  const isLogin = location.pathname === '/login';
  const showNavigation = Boolean(user) && !isLogin;

  return (
    <div className="min-h-screen bg-gray-50">
      {showNavigation && (
        <header className="bg-white border-b border-gray-200 print:hidden">
          <div className="max-w-4xl mx-auto px-4 py-3 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-xs uppercase tracking-wide text-gray-500">Caring for</p>
              <p className="font-semibold text-gray-900 truncate">
                {activeProfile ? activeProfile.displayName : 'No profile yet'}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {profiles.length > 1 && (
                <select
                  aria-label="Active patient profile"
                  value={activeProfile?.id ?? ''}
                  onChange={(event) => setActiveProfile(event.target.value)}
                  className="border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white"
                >
                  {profiles.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {profile.displayName}
                    </option>
                  ))}
                </select>
              )}

              {activeProfile && (
                <span
                  className={`text-xs font-medium px-2 py-1 rounded-full ${roleStyles[activeProfile.role]}`}
                >
                  {roleLabels[activeProfile.role]}
                </span>
              )}
            </div>
          </div>
        </header>
      )}

      <main className={showNavigation ? 'pb-16 print:pb-0' : ''}>
        {children}
      </main>

      {showNavigation && <Navigation />}
    </div>
  );
};

export default Layout;
