import React from 'react';
import { useAuth } from '../contexts/AuthContext';
import Navigation from './Navigation';
import { Outlet, useLocation } from 'react-router-dom';

const Layout: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const location = useLocation();
  const showNavigation = user && location.pathname !== '/login';

  return (
    <div className="min-h-screen bg-gray-50">
      {showNavigation && <Navigation />}
      <main className={`${showNavigation ? 'pb-16' : ''}`}>
        {children || <Outlet />}
      </main>
    </div>
  );
};

export default Layout;