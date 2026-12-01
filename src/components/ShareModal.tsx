import React, { useEffect, useState } from 'react';
import { X, Copy, Check, Link2, ShieldOff, ExternalLink, Lock } from 'lucide-react';
import type { FileItem, ShareItem } from '../types';

interface ShareModalProps {
  file: FileItem;
  token: string;
  existingShare: ShareItem | null;
  onClose: () => void;
  onUpdated: () => void;
  onOpenPublicShare: (shareToken: string) => void;
}

export const ShareModal: React.FC<ShareModalProps> = ({
  file,
  token,
  existingShare,
  onClose,
  onUpdated,
  onOpenPublicShare,
}) => {
  const [share, setShare] = useState<ShareItem | null>(existingShare);
  const [permission, setPermission] = useState<'download' | 'view'>(
    existingShare?.permission || 'download'
  );
  const [isActive, setIsActive] = useState<boolean>(
    existingShare ? existingShare.is_active === 1 : true
  );
  const [expiresInHours, setExpiresInHours] = useState<string>('24');
  const [maxViews, setMaxViews] = useState<string>(
    existingShare?.max_views ? String(existingShare.max_views) : 'unlimited'
  );
  const [passcode, setPasscode] = useState<string>('');
  const [clearPasscode, setClearPasscode] = useState<boolean>(false);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setShare(existingShare);
    if (existingShare) {
      setPermission(existingShare.permission);
      setIsActive(existingShare.is_active === 1);
      setMaxViews(existingShare.max_views ? String(existingShare.max_views) : 'unlimited');
    }
  }, [existingShare]);

  async function handleSaveShare(nextActive = isActive) {
    setSaving(true);
    setError(null);
    try {
      const parsedHours = expiresInHours === 'never' ? null : Number(expiresInHours);
      const parsedMaxViews = maxViews === 'unlimited' ? null : Number(maxViews);
      const res = await fetch(`/api/files/${encodeURIComponent(file.id)}/share`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          permission,
          isActive: nextActive,
          expiresInHours: parsedHours,
          maxViews: parsedMaxViews,
          passcode: passcode.trim() || undefined,
          clearPasscode,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not update share settings.');
        return;
      }
      setShare(data.share);
      setIsActive(data.share.is_active === 1);
      setPasscode('');
      setClearPasscode(false);
      onUpdated();
    } catch {
      setError('Network error while saving share settings.');
    } finally {
      setSaving(false);
    }
  }

  async function handleRevokeLink() {
    if (!share) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/shares/${encodeURIComponent(share.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const data = await res.json();
        setError(data.error || 'Could not revoke share link.');
        return;
      }
      setShare(null);
      onUpdated();
    } catch {
      setError('Network error while revoking share link.');
    } finally {
      setSaving(false);
    }
  }

  const publicUrl = share ? `${window.location.origin}/?share=${share.token}` : '';

  function handleCopyLink() {
    if (!publicUrl) return;
    navigator.clipboard?.writeText(publicUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Share ${file.original_name}`}
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-slate-900">Share Cloud File</h3>
            <p className="text-xs text-slate-500 truncate mt-0.5">{file.original_name}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share settings"
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {error && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700">
              {error}
            </div>
          )}

          {/* Permission Select */}
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">Access Permission</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setPermission('download')}
                className={`py-2 px-3 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                  permission === 'download'
                    ? 'bg-blue-50 border-blue-600 text-blue-800'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                View & Download
              </button>
              <button
                type="button"
                onClick={() => setPermission('view')}
                className={`py-2 px-3 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                  permission === 'view'
                    ? 'bg-blue-50 border-blue-600 text-blue-800'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                View Only (No Download)
              </button>
            </div>
          </div>

          {/* Expiration, Max Views & Status */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="share-expiry" className="block text-xs font-semibold text-slate-700">
                Link Expiration
              </label>
              <select
                id="share-expiry"
                value={expiresInHours}
                onChange={(e) => setExpiresInHours(e.target.value)}
                className="w-full px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="1">1 Hour</option>
                <option value="24">24 Hours</option>
                <option value="168">7 Days</option>
                <option value="never">Never Expires</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="share-max-views" className="block text-xs font-semibold text-slate-700">
                Max Views Cap
              </label>
              <select
                id="share-max-views"
                value={maxViews}
                onChange={(e) => setMaxViews(e.target.value)}
                className="w-full px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="unlimited">Unlimited</option>
                <option value="5">5 Views</option>
                <option value="25">25 Views</option>
                <option value="100">100 Views</option>
                <option value="500">500 Views</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-semibold text-slate-700">Visibility State</span>
              <button
                type="button"
                onClick={() => setIsActive(!isActive)}
                className={`w-full py-2 px-3 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                    : 'bg-slate-100 border-slate-300 text-slate-700'
                }`}
              >
                {isActive ? 'Enabled' : 'Paused'}
              </button>
            </div>
          </div>

          {/* Optional Passcode Protection */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="share-passcode" className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-slate-500" />
                <span>Passcode Protection (Optional)</span>
              </label>
              {share?.has_passcode === 1 && !clearPasscode && (
                <button
                  type="button"
                  onClick={() => {
                    setClearPasscode(true);
                    setPasscode('');
                  }}
                  className="text-[11px] font-medium text-red-600 hover:underline cursor-pointer"
                >
                  Remove Passcode
                </button>
              )}
            </div>
            <input
              id="share-passcode"
              type="password"
              value={passcode}
              onChange={(e) => {
                setPasscode(e.target.value);
                if (e.target.value) setClearPasscode(false);
              }}
              placeholder={
                clearPasscode
                  ? 'Passcode will be removed on save'
                  : share?.has_passcode === 1
                    ? 'Passcode active · Enter new passcode to replace'
                    : 'Minimum 4 characters to lock link'
              }
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <button
            type="button"
            onClick={() => handleSaveShare(isActive)}
            disabled={saving}
            className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>
              {saving
                ? 'Saving Share Policy...'
                : share
                  ? 'Update Share Settings'
                  : 'Generate Secure Share Link'}
            </span>
          </button>

          {share && (
            <div className="pt-4 border-t border-slate-200 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-900">
                  Generated Share URL{share.has_passcode === 1 ? ' · Passcode Locked' : ''}
                </span>
                <span className="text-slate-500 font-mono tabular-nums">
                  {share.max_views !== null
                    ? `${share.access_count} / ${share.max_views} views`
                    : `${share.access_count} ${share.access_count === 1 ? 'view' : 'views'}`}
                </span>
              </div>

              <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg font-mono text-[11px] text-slate-700 break-all">
                {publicUrl}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyLink}
                  className="flex-1 py-2 px-3 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? 'Copied Link' : 'Copy Link'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => onOpenPublicShare(share.token)}
                  className="flex-1 py-2 px-3 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Test Recipient View</span>
                </button>

                <button
                  type="button"
                  onClick={handleRevokeLink}
                  disabled={saving}
                  className="py-2 px-3 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 rounded-lg transition-colors flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <ShieldOff className="w-3.5 h-3.5" />
                  <span>Revoke</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
