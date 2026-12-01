import React from 'react';
import { Monitor, Server, Database, Cloud, Lock, ArrowRight } from 'lucide-react';
import type { DashboardStats, FileItem } from '../types';
import { formatBytes } from '../utils/format';

interface ArchitectureViewProps {
  stats: DashboardStats;
  files: FileItem[];
}

export const ArchitectureView: React.FC<ArchitectureViewProps> = ({ stats, files }) => {
  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h2 className="text-xl font-bold text-slate-900">System Architecture & SQLite Inspector</h2>
        <p className="text-sm text-slate-600 max-w-2xl">
          Live visualization of how client requests flow through authentication, relational SQLite metadata,
          and decoupled S3-compatible object storage.
        </p>
      </div>

      {/* 5-Stage Architecture Pipeline */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <h3 className="text-sm font-semibold text-slate-900 mb-5">
          End-to-End Request & Storage Pipeline
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-5 gap-3 items-stretch">
          <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 flex flex-col justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
              <Monitor className="w-4 h-4 text-blue-600 shrink-0" />
              <span>1. Client Browser</span>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Streams multipart uploads via Fetch/XHR with progress events and renders file previews.
            </p>
          </div>

          <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 flex flex-col justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
              <Server className="w-4 h-4 text-blue-600 shrink-0" />
              <span>2. API Gateway</span>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Validates MIME allowlist, 50 MB file cap, and enforces per-user 500 MB storage quota.
            </p>
          </div>

          <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 flex flex-col justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
              <Lock className="w-4 h-4 text-blue-600 shrink-0" />
              <span>3. Auth & Ownership</span>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Verifies scrypt password hashes, Bearer session tokens, and file ownership per request.
            </p>
          </div>

          <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 flex flex-col justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
              <Database className="w-4 h-4 text-blue-600 shrink-0" />
              <span>4. SQLite Metadata</span>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Stores relational rows for users, folders, S3 object keys, SHA-256 hashes, and share links.
            </p>
          </div>

          <div className="p-4 rounded-lg bg-blue-50 border border-blue-200 flex flex-col justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-blue-900">
              <Cloud className="w-4 h-4 text-blue-600 shrink-0" />
              <span>5. Object Storage</span>
            </div>
            <p className="text-xs text-blue-900/80 leading-relaxed">
              {stats.storageMode === 'aws-s3'
                ? `Connected to AWS S3 bucket "${stats.bucketName}" (${stats.region}).`
                : `Active Local S3 Vault (${stats.bucketName}) with 60s HMAC Presigned URLs.`}
            </p>
          </div>
        </div>
      </div>

      {/* Live SQLite Files Table Inspector */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Live SQLite `files` Table Records
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Demonstrates decoupling: SQLite stores lightweight metadata & S3 keys, never binary file blobs.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-600 tabular-nums">
            {files.length} {files.length === 1 ? 'record' : 'records'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                <th className="py-2.5 px-4">File Name</th>
                <th className="py-2.5 px-4">S3 Object Key</th>
                <th className="py-2.5 px-4">SHA-256 Prefix</th>
                <th className="py-2.5 px-4 text-right">Size</th>
                <th className="py-2.5 px-4">Backend</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {files.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
                    Upload a file in My Cloud Drive to inspect its live SQLite metadata record here.
                  </td>
                </tr>
              ) : (
                files.map((f) => (
                  <tr key={f.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-medium text-slate-900 max-w-[180px] truncate">
                      {f.original_name}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-600 max-w-[260px] truncate">
                      {f.s3_key}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500">
                      {f.sha256.slice(0, 16)}...
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                      {formatBytes(f.size_bytes)}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-blue-700">
                      {f.storage_backend}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Security Safeguards Reference for Viva */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <h3 className="text-sm font-semibold text-slate-900">
          Cloud Security & Engineering Safeguards Implemented
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-slate-600">
          <div className="flex items-start gap-2.5">
            <ArrowRight className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5" />
            <p>
              <strong className="text-slate-900">Salted Password Hashing:</strong> Passwords are hashed using
              per-user 16-byte random salts and <span className="font-mono">scrypt</span>, verified with constant-time comparison.
            </p>
          </div>
          <div className="flex items-start gap-2.5">
            <ArrowRight className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5" />
            <p>
              <strong className="text-slate-900">Presigned URL Access:</strong> Objects stay private. Temporary
              URLs carry an HMAC-SHA256 signature and expire automatically after 60 seconds.
            </p>
          </div>
          <div className="flex items-start gap-2.5">
            <ArrowRight className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5" />
            <p>
              <strong className="text-slate-900">Strict Ownership Enforcement:</strong> Every read, move, share,
              and delete query filters by both <span className="font-mono">file.id</span> and authenticated <span className="font-mono">user_id</span>.
            </p>
          </div>
          <div className="flex items-start gap-2.5">
            <ArrowRight className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5" />
            <p>
              <strong className="text-slate-900">Parameterized SQLite Queries:</strong> All database statements use
              bound parameters to prevent SQL injection, and filenames are sanitized against path traversal.
            </p>
          </div>
          <div className="flex items-start gap-2.5">
            <ArrowRight className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5" />
            <p>
              <strong className="text-slate-900">High-Concurrency SQLite WAL & Atomic Caps:</strong> Write-Ahead
              Logging (<span className="font-mono">WAL</span>), composite indexes, throttled audit logging, and atomic{' '}
              <span className="font-mono">max_views</span> increments prevent lock errors under burst sharing traffic.
            </p>
          </div>
          <div className="flex items-start gap-2.5">
            <ArrowRight className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5" />
            <p>
              <strong className="text-slate-900">Rate Limiting & Direct S3 Bandwidth Offload:</strong> Sliding-window
              rate limiters protect passcode unlock and share endpoints, uploads stream via temp disk without RAM bloat,
              and AWS S3 presigned URLs offload download traffic directly to S3.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
