import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest, setAuthToken } from './lib/api.ts';
import type { NfcResolution, UserProfile } from './types.ts';
import { Toast } from './components/ui.tsx';
import { AuthPage } from './pages/AuthPage.tsx';
import { StudentPortal } from './pages/StudentPortal.tsx';
import { TeacherPortal } from './pages/TeacherPortal.tsx';
import { AdminPortal } from './pages/AdminPortal.tsx';

export function UnknownAttendanceApp() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('ua_theme') === 'dark';
    } catch {
      return false;
    }
  });
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const [nfcTagParam] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('nfc') || params.get('tag');
  });
  const [nfcResolution, setNfcResolution] = useState<NfcResolution | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('ua_theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [darkMode]);

  useEffect(() => {
    if (!nfcTagParam) return;
    apiRequest<NfcResolution>(`/api/nfc/resolve?tag=${encodeURIComponent(nfcTagParam)}`)
      .then((res) => setNfcResolution(res))
      .catch(() => setNfcResolution(null));
  }, [nfcTagParam]);

  const notify = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    setToast({ message, type });
  }, []);

  const handleLogout = useCallback(() => {
    apiRequest('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setAuthToken(null);
    setUser(null);
    notify('Signed out.');
  }, [notify]);

  const toggleDark = useCallback(() => setDarkMode((d) => !d), []);

  let view: React.ReactNode;
  if (!user) {
    view = (
      <AuthPage
        darkMode={darkMode}
        onToggleDark={toggleDark}
        onAuthenticated={(u) => {
          setUser(u);
          notify(`Welcome, ${u.fullName}.`);
        }}
        nfcTagParam={nfcTagParam}
        nfcResolution={nfcResolution}
      />
    );
  } else if (user.role === 'student') {
    view = (
      <StudentPortal
        user={user}
        onUserUpdate={setUser}
        darkMode={darkMode}
        onToggleDark={toggleDark}
        onLogout={handleLogout}
        notify={notify}
        nfcTagParam={nfcTagParam}
        nfcResolution={nfcResolution}
      />
    );
  } else if (user.role === 'teacher') {
    view = (
      <TeacherPortal
        user={user}
        onUserUpdate={setUser}
        darkMode={darkMode}
        onToggleDark={toggleDark}
        onLogout={handleLogout}
        notify={notify}
      />
    );
  } else {
    view = (
      <AdminPortal
        user={user}
        darkMode={darkMode}
        onToggleDark={toggleDark}
        onLogout={handleLogout}
        notify={notify}
      />
    );
  }

  return (
    <>
      {view}
      {toast && (
        <Toast
          message={toast.message}
          type={toast.type}
          onClose={() => setToast(null)}
        />
      )}
    </>
  );
}

export default UnknownAttendanceApp;
