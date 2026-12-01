import React, { useState } from 'react';
import { Cloud, Lock, Database, Share2, ArrowRight, ShieldCheck } from 'lucide-react';
import type { User } from '../types';

interface AuthPortalProps {
  onAuthenticated: (token: string, user: User) => void;
  storageModeLabel: string;
}

export const AuthPortal: React.FC<AuthPortalProps> = ({
  onAuthenticated,
  storageModeLabel,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const payload = mode === 'login' ? { email, password } : { name, email, password };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Authentication failed.');
        return;
      }
      onAuthenticated(data.token, data.user);
    } catch {
      setError('Network error while connecting to server.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLaunchDemo() {
    setError(null);
    setDemoLoading(true);
    try {
      const res = await fetch('/api/auth/demo-session', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not launch demo session.');
        return;
      }
      onAuthenticated(data.token, data.user);
    } catch {
      setError('Network error while launching demo workspace.');
    } finally {
      setDemoLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* 3-Zone Top Bar Contract */}
      <header className="w-full bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-6 py-4 flex items-center justify-between gap-8">
          <a
            href="/"
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            NimbusVault
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a
              href="#capabilities"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Capabilities
            </a>
            <a
              href="#architecture"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Architecture
            </a>
            <a
              href="#security"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Security
            </a>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setMode(mode === 'login' ? 'register' : 'login')}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {mode === 'login' ? 'Create Account' : 'Sign In'}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-6 py-10 lg:py-14">
        {/* Balanced 2-Column Hero + Auth Split */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
          {/* Left Column: Project Overview & Architecture Highlights */}
          <div className="lg:col-span-7 flex flex-col justify-between space-y-8">
            <div className="space-y-4">
              <p className="text-xs font-medium text-blue-700 tracking-wide">
                Cloud Computing Technology Project · {storageModeLabel}
              </p>
              <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 max-w-xl [text-wrap:balance]">
                Personal cloud file storage with object-level security
              </h1>
              <p className="text-base text-slate-600 leading-relaxed max-w-xl">
                Upload, organize, preview, and share documents, media, and source code from any browser.
                File bytes reside in isolated S3-compatible object storage while SQLite indexes fast,
                queryable metadata and access permissions.
              </p>
            </div>

            <div
              id="capabilities"
              className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-6 border-t border-slate-200"
            >
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Cloud className="w-4 h-4 text-blue-600 shrink-0" />
                  <span>Decoupled Object Storage</span>
                </div>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Files are stored by unique object keys with SHA-256 integrity digests and 500 MB per-user quotas.
                </p>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Lock className="w-4 h-4 text-blue-600 shrink-0" />
                  <span>Expiring Presigned URLs</span>
                </div>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Private files are never publicly exposed. Downloads use HMAC-signed URLs valid for 60 seconds.
                </p>
              </div>

              <div className="space-y-1.5" id="architecture">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Database className="w-4 h-4 text-blue-600 shrink-0" />
                  <span>SQLite Metadata Engine</span>
                </div>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Relational tables track user accounts, folder trees, file sizes, MIME types, and share counts.
                </p>
              </div>

              <div className="space-y-1.5" id="security">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Share2 className="w-4 h-4 text-blue-600 shrink-0" />
                  <span>Permissioned Link Sharing</span>
                </div>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Generate view-only or downloadable links with custom expiration windows and instant revocation.
                </p>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="text-sm font-semibold text-slate-900">
                  Ready for live faculty demonstration
                </p>
                <p className="text-xs text-slate-500">
                  Launch a pre-populated student drive with sample CCT docs, Python Boto3 scripts, and diagrams.
                </p>
              </div>
              <button
                type="button"
                onClick={handleLaunchDemo}
                disabled={demoLoading}
                className="px-4 py-2.5 text-xs font-semibold text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
              >
                <span>{demoLoading ? 'Preparing Drive...' : 'Launch Demo Workspace'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Right Column: Sign In / Registration Panel */}
          <div className="lg:col-span-5 flex flex-col">
            <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 flex-1 flex flex-col justify-between">
              <div className="space-y-6">
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      setError(null);
                    }}
                    className={`flex-1 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      mode === 'login'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('register');
                      setError(null);
                    }}
                    className={`flex-1 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      mode === 'register'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Create Account
                  </button>
                </div>

                <div className="space-y-1">
                  <h2 className="text-xl font-bold text-slate-900">
                    {mode === 'login' ? 'Access your cloud drive' : 'Create a student cloud account'}
                  </h2>
                  <p className="text-sm text-slate-500">
                    {mode === 'login'
                      ? 'Sign in with your email and password to manage your files.'
                      : 'Each account receives an isolated namespace and 500 MB quota.'}
                  </p>
                </div>

                {error && (
                  <div
                    role="alert"
                    className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700"
                  >
                    {error}
                  </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-4">
                  {mode === 'register' && (
                    <div className="space-y-1.5">
                      <label htmlFor="auth-name" className="block text-xs font-semibold text-slate-700">
                        Full Name
                      </label>
                      <input
                        id="auth-name"
                        type="text"
                        required
                        minLength={2}
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="e.g. Alica Bob"
                        className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                      />
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <label htmlFor="auth-email" className="block text-xs font-semibold text-slate-700">
                      Email Address
                    </label>
                    <input
                      id="auth-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="student@college.edu"
                      className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="auth-password" className="block text-xs font-semibold text-slate-700">
                      Password
                    </label>
                    <input
                      id="auth-password"
                      type="password"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Minimum 6 characters"
                      className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
                  >
                    {submitting
                      ? mode === 'login'
                        ? 'Signing in...'
                        : 'Creating account...'
                      : mode === 'login'
                        ? 'Sign In to Cloud Drive'
                        : 'Register Account'}
                  </button>
                </form>
              </div>

              <div className="pt-6 mt-6 border-t border-slate-100 flex items-center gap-2 text-xs text-slate-500">
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>Passwords hashed via salted scrypt · Ownership verified per request</span>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};
