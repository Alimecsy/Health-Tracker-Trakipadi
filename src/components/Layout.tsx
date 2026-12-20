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
          {/* On a narrow phone the name and role keep their own row and the
              profile selector drops below at full width, so the selector
              cannot squeeze the patient name down to a single letter. */}
          <div className="max-w-4xl mx-auto px-4 py-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <div className="flex items-center justify-between gap-3 min-w-0">
              <div className="min-w-0">
                <p className="text-xs uppercase tracking-wide text-gray-500">Caring for</p>
                <p className="font-semibold text-gray-900 truncate">
                  {activeProfile ? activeProfile.displayName : 'No profile yet'}
                </p>
              </div>

              {activeProfile && (
                <span
                  className={`shrink-0 text-xs font-medium px-2 py-1 rounded-full ${roleStyles[activeProfile.role]}`}
                >
                  {roleLabels[activeProfile.role]}
                </span>
              )}
            </div>

            {profiles.length > 1 && (
              <div className="sm:shrink-0 sm:w-64">
                <select
                  aria-label="Active patient profile"
                  value={activeProfile?.id ?? ''}
                  onChange={(event) => setActiveProfile(event.target.value)}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-base sm:py-2 sm:text-sm bg-white"
                >
                  {profiles.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {profile.displayName}
                    </option>
                  ))}
                </select>
              </div>
            )}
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
