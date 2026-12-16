import React from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { Loader2 } from 'lucide-react';
import Layout from './components/Layout';
import Dashboard from './pages/Dashboard';
import Login from './pages/Login';
import TrackVitals from './pages/TrackVitals';
import EditReading from './pages/EditReading';
import Reports from './pages/Reports';
import Settings from './pages/Settings';
import { AuthProvider, useAuth } from './contexts/AuthContext';

function AppShell() {
  const { user, activeProfile, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
      </div>
    );
  }

  return (
    <Layout>
      {!user ? (
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      ) : (
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/login" element={<Navigate to="/" replace />} />
          <Route
            path="/track-vitals"
            element={
              <TrackVitals
                key={`${user.id}:${activeProfile?.id ?? 'no-profile'}`}
              />
            }
          />
          <Route
            path="/readings/:observationId"
            element={
              <EditReading
                key={`${user.id}:${activeProfile?.id ?? 'no-profile'}`}
              />
            }
          />
          <Route
            path="/reports"
            element={
              <Reports
                key={`${user.id}:${activeProfile?.id ?? 'no-profile'}`}
              />
            }
          />
          <Route path="/settings" element={<Settings />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      )}
    </Layout>
  );
}

function App() {
  return (
    <AuthProvider>
      <AppShell />
      {/* Kept above the fixed bottom navigation so a toast cannot block taps
          on Today, Record, Reports or Settings on a narrow phone screen. */}
      <Toaster position="bottom-center" containerStyle={{ bottom: 84 }} />
    </AuthProvider>
  );
}

export default App;
