import React, { useEffect, useState } from 'react';
import { X, Download, Copy, Check, Clock, Shield } from 'lucide-react';
import type { FileItem, PresignResponse } from '../types';
import { formatBytes, formatDateTime } from '../utils/format';

interface FilePreviewModalProps {
  file: FileItem;
  token: string;
  onClose: () => void;
  onDownload: (file: FileItem) => void;
}

export const FilePreviewModal: React.FC<FilePreviewModalProps> = ({
  file,
  token,
  onClose,
  onDownload,
}) => {
  const [presign, setPresign] = useState<PresignResponse | null>(null);
  const [textPreview, setTextPreview] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState<number>(60);

  const isImage =
    file.mime_type.startsWith('image/') ||
    /\.(png|jpg|jpeg|gif|webp|svg)$/i.test(file.original_name);
  const isVideo =
    file.mime_type.startsWith('video/') || /\.(mp4|webm|mov)$/i.test(file.original_name);
  const isPdf =
    file.mime_type === 'application/pdf' || /\.pdf$/i.test(file.original_name);
  const isText =
    file.mime_type.startsWith('text/') ||
    /\.(txt|md|csv|json|py|js|ts|html|css)$/i.test(file.original_name);

  useEffect(() => {
    let cancelled = false;

    async function loadPreview() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/files/${encodeURIComponent(file.id)}/presign`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ disposition: 'inline' }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Failed to generate presigned URL.');
        }
        if (cancelled) return;
        setPresign(data);
        setSecondsLeft(data.expiresInSeconds);

        if (isText) {
          const textRes = await fetch(data.url);
          if (textRes.ok) {
            const rawText = await textRes.text();
            if (!cancelled) {
              setTextPreview(rawText.slice(0, 18000));
            }
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load preview.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadPreview();
    return () => {
      cancelled = true;
    };
  }, [file.id, token, isText]);

  useEffect(() => {
    if (!presign) return;
    const interval = setInterval(() => {
      const remaining = Math.max(
        0,
        Math.floor((new Date(presign.expiresAt).getTime() - Date.now()) / 1000)
      );
      setSecondsLeft(remaining);
    }, 1000);
    return () => clearInterval(interval);
  }, [presign]);

  function handleCopyPresignedUrl() {
    if (!presign) return;
    const fullUrl = presign.url.startsWith('http')
      ? presign.url
      : `${window.location.origin}${presign.url}`;
    navigator.clipboard?.writeText(fullUrl);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 1800);
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${file.original_name}`}
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-slate-900 truncate">{file.original_name}</h3>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {file.category} · {formatBytes(file.size_bytes)} · Uploaded {formatDateTime(file.created_at)}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onDownload(file)}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close preview"
              className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 bg-slate-50">
          {/* Preview Pane */}
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-lg p-4 min-h-[280px] flex items-center justify-center overflow-hidden">
            {loading && <p className="text-sm text-slate-500">Generating presigned object URL...</p>}

            {!loading && error && (
              <p className="text-sm text-red-600 font-medium">{error}</p>
            )}

            {!loading && !error && presign && isImage && (
              <img
                src={presign.url}
                alt={file.original_name}
                referrerPolicy="no-referrer"
                className="max-h-[420px] max-w-full object-contain rounded"
              />
            )}

            {!loading && !error && presign && isVideo && (
              <video
                src={presign.url}
                controls
                className="max-h-[420px] w-full rounded bg-slate-900"
              />
            )}

            {!loading && !error && presign && isPdf && (
              <iframe
                src={presign.url}
                title={file.original_name}
                className="w-full h-[420px] rounded border border-slate-200"
              />
            )}

            {!loading && !error && presign && isText && textPreview !== null && (
              <pre className="w-full max-h-[420px] overflow-auto text-xs font-mono text-slate-800 bg-slate-50 p-4 rounded border border-slate-200 leading-relaxed whitespace-pre-wrap">
                {textPreview}
              </pre>
            )}

            {!loading && !error && presign && !isImage && !isVideo && !isPdf && !isText && (
              <div className="text-center space-y-3 py-10 px-4">
                <p className="text-sm font-semibold text-slate-900">
                  Inline preview is unavailable for this binary format
                </p>
                <p className="text-xs text-slate-500 max-w-sm mx-auto">
                  Use the Download button above to retrieve this object via its temporary presigned URL.
                </p>
              </div>
            )}
          </div>

          {/* Metadata & Presigned URL Inspector */}
          <div className="lg:col-span-4 space-y-4">
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
              <h4 className="text-xs font-semibold text-slate-900">Object Metadata (SQLite)</h4>
              <dl className="space-y-2.5 text-xs">
                <div>
                  <dt className="text-slate-500">S3 Object Key</dt>
                  <dd className="font-mono text-slate-800 break-all mt-0.5">{file.s3_key}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Storage Backend</dt>
                  <dd className="font-mono text-slate-800 mt-0.5">{file.storage_backend}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">MIME Type</dt>
                  <dd className="font-mono text-slate-800 mt-0.5">{file.mime_type}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">SHA-256 Digest</dt>
                  <dd className="font-mono text-slate-800 break-all mt-0.5">{file.sha256}</dd>
                </div>
              </dl>
            </div>

            {presign && (
              <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                    <Shield className="w-3.5 h-3.5 text-blue-600" />
                    <span>Presigned URL</span>
                  </div>
                  <span
                    className={`text-xs font-mono tabular-nums font-medium flex items-center gap-1 ${
                      secondsLeft > 10 ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    <Clock className="w-3 h-3" />
                    {secondsLeft > 0 ? `${secondsLeft}s TTL` : 'Expired'}
                  </span>
                </div>
                <p className="text-[11px] font-mono text-slate-600 bg-slate-50 border border-slate-200 rounded p-2 break-all max-h-24 overflow-y-auto">
                  {presign.url}
                </p>
                <button
                  type="button"
                  onClick={handleCopyPresignedUrl}
                  className="w-full py-2 px-3 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedUrl ? 'Copied Presigned URL' : 'Copy Temporary URL'}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
