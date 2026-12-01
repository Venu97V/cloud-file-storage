import React, { useEffect, useState } from 'react';
import { Download, Lock, ArrowLeft, ShieldAlert, Eye, KeyRound } from 'lucide-react';
import type { PublicShareResponse } from '../types';
import { formatBytes, formatDateTime } from '../utils/format';

interface PublicShareViewProps {
  shareToken: string;
  onExitShare: () => void;
}

export const PublicShareView: React.FC<PublicShareViewProps> = ({
  shareToken,
  onExitShare,
}) => {
  const [data, setData] = useState<PublicShareResponse | null>(null);
  const [textPreview, setTextPreview] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);

  async function loadTextIfNeeded(payload: PublicShareResponse) {
    const isText =
      payload.file.mimeType.startsWith('text/') ||
      /\.(txt|md|csv|json|py|js|ts|html|css)$/i.test(payload.file.originalName);

    if (isText && payload.viewUrl) {
      const textRes = await fetch(payload.viewUrl);
      if (textRes.ok) {
        const raw = await textRes.text();
        setTextPreview(raw.slice(0, 18000));
      }
    }
  }

  useEffect(() => {
    let cancelled = false;

    async function fetchSharedFile() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/shared/${encodeURIComponent(shareToken)}`);
        const payload = await res.json();
        if (!res.ok) {
          throw new Error(payload.error || 'Access denied or share link expired.');
        }
        if (cancelled) return;
        setData(payload);
        if (!payload.requiresPasscode) {
          await loadTextIfNeeded(payload);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to access shared file.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    fetchSharedFile();
    return () => {
      cancelled = true;
    };
  }, [shareToken]);

  async function handleUnlock(e: React.FormEvent) {
    e.preventDefault();
    setUnlockError(null);
    setUnlocking(true);
    try {
      const res = await fetch(`/api/shared/${encodeURIComponent(shareToken)}/unlock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: passcodeInput }),
      });
      const payload = await res.json();
      if (!res.ok) {
        setUnlockError(payload.error || 'Invalid passcode.');
        return;
      }
      setData(payload);
      await loadTextIfNeeded(payload);
    } catch {
      setUnlockError('Network error while verifying passcode.');
    } finally {
      setUnlocking(false);
    }
  }

  const isImage =
    data?.file.mimeType.startsWith('image/') ||
    /\.(png|jpg|jpeg|gif|webp|svg)$/i.test(data?.file.originalName || '');
  const isVideo =
    data?.file.mimeType.startsWith('video/') ||
    /\.(mp4|webm|mov)$/i.test(data?.file.originalName || '');
  const isPdf =
    data?.file.mimeType === 'application/pdf' ||
    /\.pdf$/i.test(data?.file.originalName || '');

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <header className="bg-white border-b border-slate-200 px-6 py-4">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-6">
          <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
            NimbusVault
          </span>
          <button
            type="button"
            onClick={onExitShare}
            className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Workspace</span>
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-6 py-10">
        {loading && (
          <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
            <p className="text-sm text-slate-500">Verifying share token and generating presigned object access...</p>
          </div>
        )}

        {!loading && error && (
          <div className="bg-white border border-red-200 rounded-xl p-10 text-center space-y-3 max-w-lg mx-auto">
            <div className="w-10 h-10 rounded-full bg-red-50 text-red-600 flex items-center justify-center mx-auto">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <h1 className="text-lg font-bold text-slate-900">Access Restricted</h1>
            <p className="text-sm text-slate-600">{error}</p>
            <button
              type="button"
              onClick={onExitShare}
              className="mt-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors cursor-pointer"
            >
              Return to NimbusVault
            </button>
          </div>
        )}

        {!loading && !error && data && data.requiresPasscode && (
          <div className="bg-white border border-slate-200 rounded-xl p-8 max-w-md mx-auto space-y-5">
            <div className="space-y-2 text-center">
              <div className="w-10 h-10 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center mx-auto">
                <KeyRound className="w-5 h-5" />
              </div>
              <h1 className="text-lg font-bold text-slate-900">Passcode Required</h1>
              <p className="text-xs text-slate-500">
                <strong className="text-slate-800">{data.file.ownerName}</strong> protected{' '}
                <strong className="text-slate-800">{data.file.originalName}</strong> with a passcode.
              </p>
            </div>

            {unlockError && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                {unlockError}
              </div>
            )}

            <form onSubmit={handleUnlock} className="space-y-3">
              <input
                type="password"
                required
                value={passcodeInput}
                onChange={(e) => setPasscodeInput(e.target.value)}
                placeholder="Enter share passcode..."
                autoFocus
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <button
                type="submit"
                disabled={unlocking}
                className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
              >
                {unlocking ? 'Verifying Passcode...' : 'Unlock Shared File'}
              </button>
            </form>
          </div>
        )}

        {!loading && !error && data && !data.requiresPasscode && (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <h1 className="text-lg font-bold text-slate-900 truncate">
                  {data.file.originalName}
                </h1>
                <p className="text-xs text-slate-500 tabular-nums">
                  Shared by {data.file.ownerName} · {data.file.category} · {formatBytes(data.file.sizeBytes)} · Uploaded{' '}
                  {formatDateTime(data.file.createdAt)}
                  {data.maxViews !== null && data.maxViews !== undefined && data.accessCount !== undefined
                    ? ` · View ${data.accessCount} of ${data.maxViews}`
                    : ''}
                </p>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                {data.permission === 'download' && data.downloadUrl ? (
                  <a
                    href={data.downloadUrl}
                    download={data.file.originalName}
                    className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download File</span>
                  </a>
                ) : (
                  <span className="px-3 py-2 text-xs font-medium text-slate-600 bg-slate-100 rounded-lg flex items-center gap-1.5 whitespace-nowrap">
                    <Eye className="w-3.5 h-3.5" />
                    <span>View-Only Permission</span>
                  </span>
                )}
              </div>
            </div>

            <div className="p-6 bg-slate-50 min-h-[320px] flex items-center justify-center">
              {isImage && data.viewUrl && (
                <img
                  src={data.viewUrl}
                  alt={data.file.originalName}
                  referrerPolicy="no-referrer"
                  className="max-h-[480px] max-w-full object-contain rounded"
                />
              )}

              {isVideo && data.viewUrl && (
                <video
                  src={data.viewUrl}
                  controls
                  controlsList={data.permission === 'view' ? 'nodownload' : undefined}
                  className="max-h-[480px] w-full rounded bg-slate-900"
                />
              )}

              {isPdf && data.viewUrl && (
                <iframe
                  src={data.viewUrl}
                  title={data.file.originalName}
                  className="w-full h-[480px] rounded border border-slate-200 bg-white"
                />
              )}

              {textPreview !== null && (
                <pre className="w-full max-h-[480px] overflow-auto text-xs font-mono text-slate-800 bg-white p-5 rounded-lg border border-slate-200 leading-relaxed whitespace-pre-wrap">
                  {textPreview}
                </pre>
              )}

              {!isImage && !isVideo && !isPdf && textPreview === null && (
                <div className="text-center space-y-2 py-8">
                  <Lock className="w-6 h-6 text-slate-400 mx-auto" />
                  <p className="text-sm font-semibold text-slate-900">
                    Binary file ready for authorized access
                  </p>
                  <p className="text-xs text-slate-500">
                    {data.permission === 'download'
                      ? 'Click Download File above to fetch via a temporary presigned URL.'
                      : 'The file owner has restricted this share link to view-only metadata.'}
                  </p>
                </div>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
};
