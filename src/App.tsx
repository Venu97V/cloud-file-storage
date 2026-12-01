import { useEffect, useState } from 'react';
import type { User } from './types';
import { AuthPortal } from './components/AuthPortal';
import { Dashboard } from './components/Dashboard';
import { PublicShareView } from './components/PublicShareView';

function readShareTokenFromUrl(): string | null {
  const params = new URLSearchParams(window.location.search);
  const share = params.get('share');
  return share && share.trim() ? share.trim() : null;
}

export default function App() {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [activeShareToken, setActiveShareToken] = useState<string | null>(() =>
    readShareTokenFromUrl()
  );
  const [storageModeLabel, setStorageModeLabel] = useState<string>('S3 Object Storage');

  useEffect(() => {
    fetch('/api/health')
      .then((res) => res.json())
      .then((data) => {
        if (data?.storageMode === 'aws-s3') {
          setStorageModeLabel(`AWS S3 (${data.bucketName})`);
        } else {
          setStorageModeLabel('Local S3-Compatible Vault');
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setActiveShareToken(readShareTokenFromUrl());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  function handleOpenPublicShare(shareToken: string) {
    const url = new URL(window.location.href);
    url.searchParams.set('share', shareToken);
    window.history.pushState({}, '', url.toString());
    setActiveShareToken(shareToken);
  }

  function handleExitShare() {
    const url = new URL(window.location.href);
    url.searchParams.delete('share');
    window.history.pushState({}, '', url.pathname);
    setActiveShareToken(null);
  }

  async function handleLogout() {
    if (token) {
      try {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        // Ignore network errors on logout
      }
    }
    setToken(null);
    setUser(null);
  }

  if (activeShareToken) {
    return (
      <PublicShareView
        shareToken={activeShareToken}
        onExitShare={handleExitShare}
      />
    );
  }

  if (!token || !user) {
    return (
      <AuthPortal
        storageModeLabel={storageModeLabel}
        onAuthenticated={(newToken, newUser) => {
          setToken(newToken);
          setUser(newUser);
        }}
      />
    );
  }

  return (
    <Dashboard
      user={user}
      token={token}
      onLogout={handleLogout}
      onOpenPublicShare={handleOpenPublicShare}
    />
  );
}
