import React, { useEffect } from 'react';
import { Routes, Route } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import Layout from './components/Layout';
import Dashboard from './pages/Dashboard';
import Login from './pages/Login';
import TrackVitals from './pages/TrackVitals';
import Reports from './pages/Reports';
import Settings from './pages/Settings';
import { AuthProvider } from './contexts/AuthContext';
import { OfflineManager } from './services/offlineManager';

function App() {
  console.log('App component rendering');

  useEffect(() => {
    console.log('App useEffect running');
    // Initialize offline manager when app loads
    try {
      OfflineManager.initialize();
      console.log('OfflineManager initialized successfully');
    } catch (error) {
      console.error('Failed to initialize OfflineManager:', error);
    }
  }, []);

  console.log('App about to return JSX');

  return (
    <AuthProvider>
      <Layout>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/login" element={<Login />} />
          <Route path="/track-vitals" element={<TrackVitals />} />
          <Route path="/reports" element={<Reports />} />
          <Route path="/settings" element={<Settings />} />
        </Routes>
        <Toaster position="bottom-center" />
      </Layout>
    </AuthProvider>
  );
}

export default App;