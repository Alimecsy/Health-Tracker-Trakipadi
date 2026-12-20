import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { HeartPulse, Activity, FileText, Settings, LogOut } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

const Navigation: React.FC = () => {
  const { pathname } = useLocation();
  const { logout } = useAuth();

  const navItems = [
    { path: '/', label: 'Today', icon: HeartPulse },
    { path: '/track-vitals', label: 'Record', icon: Activity },
    { path: '/reports', label: 'Reports', icon: FileText },
    { path: '/settings', label: 'Settings', icon: Settings },
  ];

  return (
    <nav className="fixed bottom-0 left-0 right-0 bg-white border-t border-gray-200 z-10 print:hidden">
      <div className="flex items-center justify-around py-2">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = pathname === item.path;
          return (
            <Link
              key={item.path}
              to={item.path}
              className={`flex min-h-[56px] flex-col items-center justify-center rounded-lg px-3 py-1 ${
                isActive ? 'text-blue-700' : 'text-gray-600'
              }`}
            >
              <Icon size={26} className={isActive ? 'text-blue-700' : 'text-gray-600'} />
              <span className="mt-1 text-sm font-medium">{item.label}</span>
            </Link>
          );
        })}
        <button
          onClick={logout}
          className="flex min-h-[56px] flex-col items-center justify-center rounded-lg px-3 py-1 text-gray-600"
        >
          <LogOut size={26} />
          <span className="mt-1 text-sm font-medium">Logout</span>
        </button>
      </div>
    </nav>
  );
};

export default Navigation;