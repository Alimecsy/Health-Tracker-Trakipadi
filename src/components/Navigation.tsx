import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { HeartPulse, Activity, FileText, Settings, LogOut } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

const Navigation: React.FC = () => {
  const { pathname } = useLocation();
  const { logout } = useAuth();

  const navItems = [
    { path: '/', label: 'Dashboard', icon: HeartPulse },
    { path: '/track-vitals', label: 'Track Vitals', icon: Activity },
    { path: '/reports', label: 'Reports', icon: FileText },
    { path: '/settings', label: 'Settings', icon: Settings },
  ];

  return (
    <nav className="fixed bottom-0 left-0 right-0 bg-white border-t border-gray-200 z-10">
      <div className="flex justify-around items-center py-3">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = pathname === item.path;
          return (
            <Link
              key={item.path}
              to={item.path}
              className={`flex flex-col items-center px-4 py-2 rounded-lg ${isActive ? 'text-blue-600' : 'text-gray-500'}`}
            >
              <Icon size={24} className={isActive ? 'text-blue-600' : 'text-gray-500'} />
              <span className="text-xs mt-1">{item.label}</span>
            </Link>
          );
        })}
        <button
          onClick={logout}
          className="flex flex-col items-center px-4 py-2 rounded-lg text-gray-500"
        >
          <LogOut size={24} />
          <span className="text-xs mt-1">Logout</span>
        </button>
      </div>
    </nav>
  );
};

export default Navigation;