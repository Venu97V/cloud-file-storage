import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import dotenv from 'dotenv';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createServer as createViteServer } from 'vite';

dotenv.config();

const PORT = 3000;
const MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB per file
const DEFAULT_QUOTA_BYTES = 500 * 1024 * 1024; // 500 MB per user
const PRESIGN_TTL_SECONDS = 60;

const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const PRESIGN_SECRET = process.env.PRESIGN_SECRET || SESSION_SECRET;

const AWS_ACCESS_KEY_ID = process.env.AWS_ACCESS_KEY_ID?.trim() || '';
const AWS_SECRET_ACCESS_KEY = process.env.AWS_SECRET_ACCESS_KEY?.trim() || '';
const AWS_REGION = process.env.AWS_REGION?.trim() || 'ap-south-1';
const AWS_S3_BUCKET_NAME = process.env.AWS_S3_BUCKET_NAME?.trim() || '';

const IS_AWS_CONFIGURED = Boolean(
  AWS_ACCESS_KEY_ID && AWS_SECRET_ACCESS_KEY && AWS_REGION && AWS_S3_BUCKET_NAME
);

const s3Client = IS_AWS_CONFIGURED
  ? new S3Client({
      region: AWS_REGION,
      credentials: {
        accessKeyId: AWS_ACCESS_KEY_ID,
        secretAccessKey: AWS_SECRET_ACCESS_KEY,
      },
    })
  : null;

const STORAGE_ROOT = path.resolve(process.cwd(), 'storage');
const BUCKET_DIR = path.resolve(STORAGE_ROOT, 's3-bucket');
const TMP_UPLOAD_DIR = path.resolve(STORAGE_ROOT, 'tmp-uploads');
fs.mkdirSync(BUCKET_DIR, { recursive: true });
fs.mkdirSync(TMP_UPLOAD_DIR, { recursive: true });

// Clean up any orphaned temp upload staging files from prior runs
for (const entry of fs.readdirSync(TMP_UPLOAD_DIR)) {
  fs.rmSync(path.join(TMP_UPLOAD_DIR, entry), { force: true });
}

const DB_PATH = path.resolve(STORAGE_ROOT, 'cloud_vault.db');
const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  PRAGMA synchronous = NORMAL;
  PRAGMA temp_store = MEMORY;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    quota_bytes INTEGER NOT NULL DEFAULT 524288000,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS folders (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS files (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    folder_id TEXT,
    original_name TEXT NOT NULL,
    s3_key TEXT NOT NULL UNIQUE,
    mime_type TEXT NOT NULL,
    category TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    storage_backend TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (folder_id) REFERENCES folders(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS shared_links (
    id TEXT PRIMARY KEY,
    token TEXT NOT NULL UNIQUE,
    file_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    permission TEXT NOT NULL DEFAULT 'download',
    is_active INTEGER NOT NULL DEFAULT 1,
    expires_at TEXT,
    passcode_hash TEXT,
    access_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS activity_logs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    action TEXT NOT NULL,
    target_name TEXT NOT NULL,
    details TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
`);

function ensureColumn(tableName: string, columnName: string, alterSql: string): void {
  const cols = db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === columnName)) {
    db.exec(alterSql);
  }
}

ensureColumn('files', 'is_starred', 'ALTER TABLE files ADD COLUMN is_starred INTEGER NOT NULL DEFAULT 0');
ensureColumn('files', 'deleted_at', 'ALTER TABLE files ADD COLUMN deleted_at TEXT');
ensureColumn('shared_links', 'passcode_hash', 'ALTER TABLE shared_links ADD COLUMN passcode_hash TEXT');
ensureColumn('shared_links', 'max_views', 'ALTER TABLE shared_links ADD COLUMN max_views INTEGER');

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_files_user_deleted ON files(user_id, deleted_at, created_at);
  CREATE INDEX IF NOT EXISTS idx_files_folder ON files(folder_id);
  CREATE INDEX IF NOT EXISTS idx_shares_token ON shared_links(token);
  CREATE INDEX IF NOT EXISTS idx_shares_file_user ON shared_links(file_id, user_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_user_expires ON sessions(user_id, expires_at);
  CREATE INDEX IF NOT EXISTS idx_activity_user_created ON activity_logs(user_id, created_at);
`);

function pruneExpiredSessions(): void {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(new Date().toISOString());
}
pruneExpiredSessions();
setInterval(pruneExpiredSessions, 30 * 60 * 1000).unref();

interface UserRow {
  id: string;
  name: string;
  email: string;
  password_hash: string;
  quota_bytes: number;
  created_at: string;
}

interface FileRow {
  id: string;
  user_id: string;
  folder_id: string | null;
  original_name: string;
  s3_key: string;
  mime_type: string;
  category: string;
  size_bytes: number;
  sha256: string;
  storage_backend: string;
  is_starred: number;
  deleted_at: string | null;
  created_at: string;
}

interface ShareRow {
  id: string;
  token: string;
  file_id: string;
  user_id: string;
  permission: string;
  is_active: number;
  expires_at: string | null;
  passcode_hash: string | null;
  max_views: number | null;
  access_count: number;
  created_at: string;
}

interface AuthedRequest extends Request {
  user?: {
    id: string;
    name: string;
    email: string;
    quotaBytes: number;
  };
  sessionTokenHash?: string;
}

const ALLOWED_EXTENSIONS = new Set([
  '.pdf', '.doc', '.docx', '.txt', '.md', '.csv', '.json', '.xlsx', '.pptx',
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg',
  '.mp4', '.webm', '.mov',
  '.zip', '.py', '.js', '.ts', '.html', '.css',
]);

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const actualBuf = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function logActivity(userId: string, action: string, targetName: string, details: string): void {
  db.prepare(
    'INSERT INTO activity_logs (id, user_id, action, target_name, details, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(crypto.randomUUID(), userId, action, targetName, details, new Date().toISOString());
}

function createSession(userId: string): string {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expires = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  db.prepare(
    'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)'
  ).run(tokenHash, userId, now.toISOString(), expires.toISOString());
  return rawToken;
}

function sanitizeFilename(filename: string): string {
  const base = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, '_');
  return base.slice(0, 120) || 'unnamed_file';
}

function detectCategory(filename: string, mimeType: string): string {
  const ext = path.extname(filename).toLowerCase();
  if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'].includes(ext) || mimeType.startsWith('image/')) {
    return 'Images';
  }
  if (['.mp4', '.webm', '.mov'].includes(ext) || mimeType.startsWith('video/')) {
    return 'Videos';
  }
  if (['.pdf', '.doc', '.docx', '.txt', '.md', '.csv', '.xlsx', '.pptx'].includes(ext)) {
    return 'Documents';
  }
  return 'Code & Archives';
}

function resolveSafeBucketPath(s3Key: string): string {
  const normalized = s3Key.replace(/^\/+/, '');
  const resolved = path.resolve(BUCKET_DIR, normalized);
  if (!resolved.startsWith(BUCKET_DIR + path.sep)) {
    throw new Error('Invalid object key path');
  }
  return resolved;
}

async function putObjectInStorage(s3Key: string, buffer: Buffer, mimeType: string): Promise<string> {
  if (s3Client && IS_AWS_CONFIGURED) {
    await s3Client.send(
      new PutObjectCommand({
        Bucket: AWS_S3_BUCKET_NAME,
        Key: s3Key,
        Body: buffer,
        ContentType: mimeType,
      })
    );
    return `aws-s3://${AWS_S3_BUCKET_NAME}`;
  }
  const targetPath = resolveSafeBucketPath(s3Key);
  await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.promises.writeFile(targetPath, buffer);
  return 'local-s3-vault';
}

async function putFileStreamInStorage(s3Key: string, sourceFilePath: string, mimeType: string): Promise<string> {
  if (s3Client && IS_AWS_CONFIGURED) {
    const stream = fs.createReadStream(sourceFilePath);
    await s3Client.send(
      new PutObjectCommand({
        Bucket: AWS_S3_BUCKET_NAME,
        Key: s3Key,
        Body: stream,
        ContentType: mimeType,
      })
    );
    return `aws-s3://${AWS_S3_BUCKET_NAME}`;
  }
  const targetPath = resolveSafeBucketPath(s3Key);
  await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.promises.copyFile(sourceFilePath, targetPath);
  return 'local-s3-vault';
}

function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

interface RateLimitOptions {
  windowMs: number;
  maxRequests: number;
  keyFn?: (req: Request) => string;
  errorMessage: string;
}

function createRateLimiter(options: RateLimitOptions) {
  const hits = new Map<string, number[]>();

  setInterval(() => {
    const cutoff = Date.now() - options.windowMs;
    for (const [key, timestamps] of hits.entries()) {
      const recent = timestamps.filter((ts) => ts > cutoff);
      if (recent.length === 0) {
        hits.delete(key);
      } else {
        hits.set(key, recent);
      }
    }
  }, Math.max(options.windowMs, 60_000)).unref();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const key = options.keyFn ? options.keyFn(req) : getClientIp(req);
    const recent = (hits.get(key) || []).filter((ts) => ts > cutoff);

    if (recent.length >= options.maxRequests) {
      const oldestMs = recent[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldestMs + options.windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
      res.setHeader('X-RateLimit-Remaining', '0');
      res.status(429).json({ error: options.errorMessage });
      return;
    }

    recent.push(now);
    hits.set(key, recent);
    res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, options.maxRequests - recent.length)));
    next();
  };
}

const lastShareActivityLogMs = new Map<string, number>();

function logThrottledShareAccess(userId: string, shareId: string, fileName: string, note: string, isFirstView: boolean): void {
  const now = Date.now();
  const lastLogged = lastShareActivityLogMs.get(shareId) || 0;
  if (isFirstView || now - lastLogged >= 60_000) {
    lastShareActivityLogMs.set(shareId, now);
    if (lastShareActivityLogMs.size > 5000) {
      lastShareActivityLogMs.clear();
    }
    logActivity(userId, 'SHARE_ACCESSED', fileName, note);
  }
}

function incrementShareAccessAtomically(shareId: string): boolean {
  const result = db
    .prepare(
      `UPDATE shared_links
       SET access_count = access_count + 1
       WHERE id = ? AND is_active = 1 AND (max_views IS NULL OR access_count < max_views)`
    )
    .run(shareId);
  return result.changes > 0;
}

const pendingUploadBytes = new Map<string, number>();

function reserveUserQuota(userId: string, quotaBytes: number, addBytes: number): boolean {
  const usageRow = db
    .prepare('SELECT COALESCE(SUM(size_bytes), 0) AS used FROM files WHERE user_id = ?')
    .get(userId) as { used: number };
  const inflight = pendingUploadBytes.get(userId) || 0;
  if (usageRow.used + inflight + addBytes > quotaBytes) {
    return false;
  }
  pendingUploadBytes.set(userId, inflight + addBytes);
  return true;
}

function releaseUserQuota(userId: string, bytes: number): void {
  const inflight = pendingUploadBytes.get(userId) || 0;
  const remaining = Math.max(0, inflight - bytes);
  if (remaining === 0) {
    pendingUploadBytes.delete(userId);
  } else {
    pendingUploadBytes.set(userId, remaining);
  }
}

async function storeUploadedFileForUser(
  userId: string,
  folderId: string | null,
  uploaded: Express.Multer.File
) {
  const fileId = crypto.randomUUID();
  const safeName = sanitizeFilename(uploaded.originalname);
  const s3Key = `users/${userId}/${fileId.slice(0, 8)}_${safeName}`;
  const sha256 = await computeFileSha256(uploaded.path);
  const mimeType = uploaded.mimetype || 'application/octet-stream';
  const category = detectCategory(safeName, mimeType);
  const storageBackend = await putFileStreamInStorage(s3Key, uploaded.path, mimeType);
  const createdAt = new Date().toISOString();

  db.prepare(
    `INSERT INTO files (id, user_id, folder_id, original_name, s3_key, mime_type, category, size_bytes, sha256, storage_backend, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    fileId,
    userId,
    folderId,
    uploaded.originalname,
    s3Key,
    mimeType,
    category,
    uploaded.size,
    sha256,
    storageBackend,
    createdAt
  );

  const createdFile = db.prepare('SELECT * FROM files WHERE id = ?').get(fileId);
  logActivity(userId, 'UPLOAD', uploaded.originalname, `Stored object at ${s3Key} (${storageBackend})`);
  return createdFile;
}

async function deleteObjectFromStorage(s3Key: string, storageBackend: string): Promise<void> {
  if (s3Client && IS_AWS_CONFIGURED && storageBackend.startsWith('aws-s3://')) {
    await s3Client.send(
      new DeleteObjectCommand({
        Bucket: AWS_S3_BUCKET_NAME,
        Key: s3Key,
      })
    );
    return;
  }
  const targetPath = resolveSafeBucketPath(s3Key);
  if (fs.existsSync(targetPath)) {
    fs.unlinkSync(targetPath);
  }
}

function signPresignedParams(
  fileId: string,
  expiresMs: number,
  disposition: 'attachment' | 'inline',
  s3Key: string
): string {
  return crypto
    .createHmac('sha256', PRESIGN_SECRET)
    .update(`${fileId}:${expiresMs}:${disposition}:${s3Key}`)
    .digest('hex');
}

async function createPresignedObjectUrl(
  file: FileRow,
  disposition: 'attachment' | 'inline',
  ttlSeconds = PRESIGN_TTL_SECONDS
): Promise<{ url: string; expiresAt: string; expiresInSeconds: number }> {
  const expiresAtDate = new Date(Date.now() + ttlSeconds * 1000);

  if (s3Client && IS_AWS_CONFIGURED && file.storage_backend.startsWith('aws-s3://')) {
    const command = new GetObjectCommand({
      Bucket: AWS_S3_BUCKET_NAME,
      Key: file.s3_key,
      ResponseContentDisposition: `${disposition}; filename="${sanitizeFilename(file.original_name)}"`,
    });
    const url = await getSignedUrl(s3Client, command, { expiresIn: ttlSeconds });
    return { url, expiresAt: expiresAtDate.toISOString(), expiresInSeconds: ttlSeconds };
  }

  const expiresMs = expiresAtDate.getTime();
  const sig = signPresignedParams(file.id, expiresMs, disposition, file.s3_key);
  const url = `/api/s3-object/${encodeURIComponent(file.id)}?expires=${expiresMs}&disposition=${disposition}&sig=${sig}`;
  return { url, expiresAt: expiresAtDate.toISOString(), expiresInSeconds: ttlSeconds };
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const rawToken = authHeader.slice(7).trim();
  if (!rawToken) {
    res.status(401).json({ error: 'Invalid session token' });
    return;
  }

  const tokenHash = hashToken(rawToken);
  const row = db
    .prepare(
      `SELECT u.id, u.name, u.email, u.quota_bytes, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as
    | { id: string; name: string; email: string; quota_bytes: number; expires_at: string }
    | undefined;

  if (!row || new Date(row.expires_at).getTime() < Date.now()) {
    if (row) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    }
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }

  req.user = {
    id: row.id,
    name: row.name,
    email: row.email,
    quotaBytes: row.quota_bytes,
  };
  req.sessionTokenHash = tokenHash;
  next();
}

async function seedDemoFilesIfEmpty(userId: string): Promise<void> {
  const existing = db.prepare('SELECT COUNT(*) AS count FROM files WHERE user_id = ?').get(userId) as {
    count: number;
  };
  if (existing.count > 0) return;

  const academicFolderId = crypto.randomUUID();
  const datasetsFolderId = crypto.randomUUID();
  const now = new Date().toISOString();

  db.prepare('INSERT INTO folders (id, user_id, name, created_at) VALUES (?, ?, ?, ?)').run(
    academicFolderId,
    userId,
    'CCT Project Docs',
    now
  );
  db.prepare('INSERT INTO folders (id, user_id, name, created_at) VALUES (?, ?, ?, ?)').run(
    datasetsFolderId,
    userId,
    'AWS S3 Scripts',
    now
  );

  const sampleFiles: Array<{
    name: string;
    mime: string;
    folderId: string | null;
    content: string;
  }> = [
    {
      name: 'CCT_Project_Abstract.txt',
      mime: 'text/plain',
      folderId: academicFolderId,
      content: [
        'CLOUD FILE STORAGE SYSTEM — CCT PROJECT ABSTRACT',
        '=================================================',
        '',
        'Objective:',
        'Design and implement a secure, multi-user web-based cloud file storage platform',
        'allowing users to upload, organize, download, delete, and share files across devices.',
        '',
        'Architecture:',
        'Browser Client -> Web API Server -> Auth & Ownership Layer -> SQLite Metadata + S3 Object Storage',
        '',
        'Cloud Concepts Demonstrated:',
        '1. Decoupled Compute & Object Storage (AWS S3 / Boto3)',
        '2. Time-Limited Presigned URLs for Private File Downloads',
        '3. Per-User Storage Quota Enforcement & Password Hashing',
        '4. Role-Based Access Control & Revocable Shared Links',
      ].join('\n'),
    },
    {
      name: 's3_boto3_client.py',
      mime: 'text/x-python',
      folderId: datasetsFolderId,
      content: [
        'import os',
        'import boto3',
        'from botocore.exceptions import ClientError',
        '',
        'def get_s3_client():',
        '    return boto3.client(',
        '        "s3",',
        '        aws_access_key_id=os.getenv("AWS_ACCESS_KEY_ID"),',
        '        aws_secret_access_key=os.getenv("AWS_SECRET_ACCESS_KEY"),',
        '        region_name=os.getenv("AWS_REGION", "ap-south-1"),',
        '    )',
        '',
        'def generate_presigned_download(bucket: str, object_key: str, expiry: int = 60):',
        '    client = get_s3_client()',
        '    return client.generate_presigned_url(',
        '        "get_object",',
        '        Params={"Bucket": bucket, "Key": object_key},',
        '        ExpiresIn=expiry,',
        '    )',
      ].join('\n'),
    },
    {
      name: 'storage_benchmark.csv',
      mime: 'text/csv',
      folderId: null,
      content: [
        'test_case,file_size_mb,upload_latency_ms,presigned_ttl_sec,status',
        'PDF_Report_Upload,2.4,185,60,PASSED',
        'Image_Asset_Upload,1.1,92,60,PASSED',
        'Unauthorized_Share_Block,0.5,14,0,BLOCKED_403',
        'Expired_Presigned_URL,2.4,11,60,BLOCKED_403',
      ].join('\n'),
    },
    {
      name: 'cloud_architecture_diagram.svg',
      mime: 'image/svg+xml',
      folderId: academicFolderId,
      content: `<svg xmlns="http://www.w3.org/2000/svg" width="880" height="360" viewBox="0 0 880 360">
  <rect width="880" height="360" fill="#f8fafc" rx="12"/>
  <rect x="32" y="120" width="160" height="100" rx="10" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.5"/>
  <text x="112" y="164" font-family="sans-serif" font-size="14" font-weight="700" fill="#0f172a" text-anchor="middle">User Browser</text>
  <text x="112" y="186" font-family="sans-serif" font-size="11" fill="#64748b" text-anchor="middle">HTML / CSS / JS</text>
  <line x1="192" y1="170" x2="248" y2="170" stroke="#2563eb" stroke-width="2"/>
  <rect x="248" y="120" width="175" height="100" rx="10" fill="#eff6ff" stroke="#2563eb" stroke-width="1.5"/>
  <text x="335" y="164" font-family="sans-serif" font-size="14" font-weight="700" fill="#1e3a8a" text-anchor="middle">Application Server</text>
  <text x="335" y="186" font-family="sans-serif" font-size="11" fill="#1d4ed8" text-anchor="middle">Auth + Ownership Checks</text>
  <line x1="423" y1="150" x2="495" y2="95" stroke="#475569" stroke-width="2"/>
  <line x1="423" y1="190" x2="495" y2="245" stroke="#2563eb" stroke-width="2"/>
  <rect x="495" y="45" width="340" height="95" rx="10" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.5"/>
  <text x="665" y="86" font-family="sans-serif" font-size="14" font-weight="700" fill="#0f172a" text-anchor="middle">SQLite Metadata Database</text>
  <text x="665" y="108" font-family="sans-serif" font-size="11" fill="#64748b" text-anchor="middle">Users · File Keys · Sizes · Share Permissions</text>
  <rect x="495" y="200" width="340" height="95" rx="10" fill="#ffffff" stroke="#2563eb" stroke-width="1.5"/>
  <text x="665" y="241" font-family="sans-serif" font-size="14" font-weight="700" fill="#0f172a" text-anchor="middle">AWS S3 Object Storage</text>
  <text x="665" y="263" font-family="sans-serif" font-size="11" fill="#64748b" text-anchor="middle">Encrypted Objects · Expiring Presigned URLs</text>
</svg>`,
    },
  ];

  for (const item of sampleFiles) {
    const fileId = crypto.randomUUID();
    const buf = Buffer.from(item.content, 'utf8');
    const safeName = sanitizeFilename(item.name);
    const s3Key = `users/${userId}/${fileId.slice(0, 8)}_${safeName}`;
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    const backend = await putObjectInStorage(s3Key, buf, item.mime);
    const category = detectCategory(safeName, item.mime);

    db.prepare(
      `INSERT INTO files (id, user_id, folder_id, original_name, s3_key, mime_type, category, size_bytes, sha256, storage_backend, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(fileId, userId, item.folderId, item.name, s3Key, item.mime, category, buf.length, sha256, backend, now);
  }
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, TMP_UPLOAD_DIR),
    filename: (_req, file, cb) => {
      const unique = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}`;
      cb(null, `${unique}_${sanitizeFilename(file.originalname)}`);
    },
  }),
  limits: { fileSize: MAX_FILE_SIZE_BYTES },
});

const authRateLimiter = createRateLimiter({
  windowMs: 5 * 60 * 1000,
  maxRequests: 30,
  errorMessage: 'Too many authentication attempts. Please wait a few minutes and try again.',
});

const publicShareRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 120,
  errorMessage: 'High share traffic from your network. Please wait a moment before retrying.',
});

const unlockRateLimiter = createRateLimiter({
  windowMs: 5 * 60 * 1000,
  maxRequests: 10,
  keyFn: (req) => `${getClientIp(req)}:${req.params.token}`,
  errorMessage: 'Too many passcode attempts for this shared link. Try again in a few minutes.',
});

const objectAccessRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 180,
  errorMessage: 'Download rate limit reached. Please retry in a few seconds.',
});

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      storageMode: IS_AWS_CONFIGURED ? 'aws-s3' : 'local-s3-vault',
      region: AWS_REGION,
      bucketName: IS_AWS_CONFIGURED ? AWS_S3_BUCKET_NAME : 'nimbusvault-local-s3-bucket',
      walMode: true,
      rateLimiting: true,
      diskStreamedUploads: true,
    });
  });

  app.post('/api/auth/register', authRateLimiter, (req: Request, res: Response) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (name.length < 2 || name.length > 80) {
      res.status(400).json({ error: 'Name must be between 2 and 80 characters.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters long.' });
      return;
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const userId = crypto.randomUUID();
    const passwordHash = hashPassword(password);
    const createdAt = new Date().toISOString();

    db.prepare(
      'INSERT INTO users (id, name, email, password_hash, quota_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(userId, name, email, passwordHash, DEFAULT_QUOTA_BYTES, createdAt);

    const token = createSession(userId);
    res.status(201).json({
      token,
      user: { id: userId, name, email, quotaBytes: DEFAULT_QUOTA_BYTES },
    });
  });

  app.post('/api/auth/login', authRateLimiter, (req: Request, res: Response) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow | undefined;
    if (!user || !verifyPassword(password, user.password_hash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const token = createSession(user.id);
    res.json({
      token,
      user: { id: user.id, name: user.name, email: user.email, quotaBytes: user.quota_bytes },
    });
  });

  app.post('/api/auth/demo-session', async (_req: Request, res: Response) => {
    try {
      const demoEmail = 'student.demo@nimbusvault.edu';
      let user = db.prepare('SELECT * FROM users WHERE email = ?').get(demoEmail) as UserRow | undefined;

      if (!user) {
        const userId = crypto.randomUUID();
        const randomSecret = crypto.randomBytes(24).toString('hex');
        const passwordHash = hashPassword(randomSecret);
        const createdAt = new Date().toISOString();
        db.prepare(
          'INSERT INTO users (id, name, email, password_hash, quota_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?)'
        ).run(userId, 'Aarav Sharma (B.E. CSE)', demoEmail, passwordHash, DEFAULT_QUOTA_BYTES, createdAt);
        user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as unknown as UserRow;
      }

      await seedDemoFilesIfEmpty(user.id);
      const token = createSession(user.id);
      res.json({
        token,
        user: { id: user.id, name: user.name, email: user.email, quotaBytes: user.quota_bytes },
      });
    } catch (err) {
      console.error('Demo session error:', err);
      res.status(500).json({ error: 'Failed to launch demonstration workspace.' });
    }
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res: Response) => {
    if (req.sessionTokenHash) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.sessionTokenHash);
    }
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res: Response) => {
    res.json({ user: req.user });
  });

  app.get('/api/dashboard', requireAuth, (req: AuthedRequest, res: Response) => {
    const userId = req.user!.id;
    const folders = db
      .prepare('SELECT id, name, created_at FROM folders WHERE user_id = ? ORDER BY name ASC')
      .all(userId);

    const allFiles = db
      .prepare(
        `SELECT f.*, fl.name AS folder_name,
          (SELECT COUNT(*) FROM shared_links sl WHERE sl.file_id = f.id AND sl.is_active = 1) AS active_shares
         FROM files f
         LEFT JOIN folders fl ON fl.id = f.folder_id
         WHERE f.user_id = ? AND f.deleted_at IS NULL
         ORDER BY f.created_at DESC`
      )
      .all(userId) as unknown as Array<FileRow & { folder_name: string | null; active_shares: number }>;

    const trashedFiles = db
      .prepare(
        `SELECT f.*, fl.name AS folder_name, 0 AS active_shares
         FROM files f
         LEFT JOIN folders fl ON fl.id = f.folder_id
         WHERE f.user_id = ? AND f.deleted_at IS NOT NULL
         ORDER BY f.deleted_at DESC`
      )
      .all(userId) as unknown as Array<FileRow & { folder_name: string | null; active_shares: number }>;

    const totalBytes =
      allFiles.reduce((sum, f) => sum + f.size_bytes, 0) +
      trashedFiles.reduce((sum, f) => sum + f.size_bytes, 0);

    const categoryUsage: Record<string, { count: number; bytes: number }> = {
      Documents: { count: 0, bytes: 0 },
      Images: { count: 0, bytes: 0 },
      Videos: { count: 0, bytes: 0 },
      'Code & Archives': { count: 0, bytes: 0 },
    };

    for (const file of allFiles) {
      if (!categoryUsage[file.category]) {
        categoryUsage[file.category] = { count: 0, bytes: 0 };
      }
      categoryUsage[file.category].count += 1;
      categoryUsage[file.category].bytes += file.size_bytes;
    }

    const activeShareCount = (
      db
        .prepare(
          `SELECT COUNT(*) AS count
           FROM shared_links sl
           JOIN files f ON f.id = sl.file_id
           WHERE sl.user_id = ? AND sl.is_active = 1 AND f.deleted_at IS NULL`
        )
        .get(userId) as { count: number }
    ).count;

    const starredCount = allFiles.filter((f) => f.is_starred === 1).length;

    res.json({
      stats: {
        totalFiles: allFiles.length,
        starredCount,
        trashedCount: trashedFiles.length,
        usedBytes: totalBytes,
        quotaBytes: req.user!.quotaBytes,
        activeShareCount,
        categoryUsage,
        storageMode: IS_AWS_CONFIGURED ? 'aws-s3' : 'local-s3-vault',
        bucketName: IS_AWS_CONFIGURED ? AWS_S3_BUCKET_NAME : 'nimbusvault-local-s3-bucket',
        region: AWS_REGION,
      },
      folders,
      files: allFiles,
      trashedFiles,
    });
  });

  app.post('/api/folders', requireAuth, (req: AuthedRequest, res: Response) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (name.length < 1 || name.length > 60) {
      res.status(400).json({ error: 'Folder name must be between 1 and 60 characters.' });
      return;
    }
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    db.prepare('INSERT INTO folders (id, user_id, name, created_at) VALUES (?, ?, ?, ?)').run(
      id,
      req.user!.id,
      name,
      createdAt
    );
    res.status(201).json({ folder: { id, name, created_at: createdAt } });
  });

  app.delete('/api/folders/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const folderId = req.params.id;
    const folder = db
      .prepare('SELECT id FROM folders WHERE id = ? AND user_id = ?')
      .get(folderId, req.user!.id);
    if (!folder) {
      res.status(404).json({ error: 'Folder not found.' });
      return;
    }
    db.prepare('UPDATE files SET folder_id = NULL WHERE folder_id = ? AND user_id = ?').run(
      folderId,
      req.user!.id
    );
    db.prepare('DELETE FROM folders WHERE id = ? AND user_id = ?').run(folderId, req.user!.id);
    res.json({ ok: true });
  });

  app.post('/api/files/upload', requireAuth, upload.single('file'), async (req: AuthedRequest, res: Response) => {
    const uploaded = req.file;
    const userId = req.user!.id;
    let reservedBytes = 0;

    try {
      if (!uploaded) {
        res.status(400).json({ error: 'No file received.' });
        return;
      }

      const ext = path.extname(uploaded.originalname).toLowerCase();
      if (!ALLOWED_EXTENSIONS.has(ext)) {
        res.status(400).json({
          error: `File type "${ext || 'unknown'}" is not permitted. Allowed types include PDF, DOCX, TXT, CSV, PNG, JPG, MP4, ZIP, and code files.`,
        });
        return;
      }

      if (!reserveUserQuota(userId, req.user!.quotaBytes, uploaded.size)) {
        res.status(413).json({
          error: 'Upload exceeds your 500 MB cloud storage quota. Delete unused files to free space.',
        });
        return;
      }
      reservedBytes = uploaded.size;

      const folderIdRaw = typeof req.body?.folderId === 'string' && req.body.folderId.trim() ? req.body.folderId.trim() : null;
      if (folderIdRaw) {
        const folderExists = db
          .prepare('SELECT id FROM folders WHERE id = ? AND user_id = ?')
          .get(folderIdRaw, userId);
        if (!folderExists) {
          res.status(400).json({ error: 'Target folder does not exist.' });
          return;
        }
      }

      const createdFile = await storeUploadedFileForUser(userId, folderIdRaw, uploaded);
      res.status(201).json({ file: createdFile });
    } catch (err) {
      console.error('Upload error:', err);
      res.status(500).json({ error: 'Cloud upload failed. Please try again.' });
    } finally {
      if (reservedBytes > 0) {
        releaseUserQuota(userId, reservedBytes);
      }
      if (uploaded?.path) {
        await fs.promises.unlink(uploaded.path).catch(() => {});
      }
    }
  });

  app.post('/api/files/upload-batch', requireAuth, upload.array('files', 20), async (req: AuthedRequest, res: Response) => {
    const files = Array.isArray(req.files) ? (req.files as Express.Multer.File[]) : [];
    const userId = req.user!.id;
    const reservedPerFile = new Map<string, number>();

    try {
      if (files.length === 0) {
        res.status(400).json({ error: 'No files received.' });
        return;
      }

      const folderIdRaw = typeof req.body?.folderId === 'string' && req.body.folderId.trim() ? req.body.folderId.trim() : null;
      if (folderIdRaw) {
        const folderExists = db
          .prepare('SELECT id FROM folders WHERE id = ? AND user_id = ?')
          .get(folderIdRaw, userId);
        if (!folderExists) {
          res.status(400).json({ error: 'Target folder does not exist.' });
          return;
        }
      }

      const uploadedRecords: unknown[] = [];
      const failedItems: Array<{ name: string; error: string }> = [];

      const validQueue: Express.Multer.File[] = [];
      for (const item of files) {
        const ext = path.extname(item.originalname).toLowerCase();
        if (!ALLOWED_EXTENSIONS.has(ext)) {
          failedItems.push({
            name: item.originalname,
            error: `File type "${ext || 'unknown'}" is not permitted.`,
          });
          continue;
        }
        if (!reserveUserQuota(userId, req.user!.quotaBytes, item.size)) {
          failedItems.push({
            name: item.originalname,
            error: 'Exceeds your 500 MB cloud storage quota.',
          });
          continue;
        }
        reservedPerFile.set(item.path, item.size);
        validQueue.push(item);
      }

      await Promise.all(
        validQueue.map(async (item) => {
          try {
            const record = await storeUploadedFileForUser(userId, folderIdRaw, item);
            uploadedRecords.push(record);
          } catch (err) {
            console.error(`Batch upload error for ${item.originalname}:`, err);
            failedItems.push({ name: item.originalname, error: 'Storage upload failed.' });
          }
        })
      );

      if (uploadedRecords.length === 0) {
        res.status(400).json({
          error: failedItems[0]?.error || 'No files could be uploaded.',
          uploaded: [],
          failed: failedItems,
        });
        return;
      }

      res.status(201).json({
        uploaded: uploadedRecords,
        failed: failedItems,
        uploadedCount: uploadedRecords.length,
        failedCount: failedItems.length,
      });
    } catch (err) {
      console.error('Batch upload error:', err);
      res.status(500).json({ error: 'Batch cloud upload failed. Please try again.' });
    } finally {
      for (const bytes of reservedPerFile.values()) {
        releaseUserQuota(userId, bytes);
      }
      await Promise.all(
        files.map((item) => (item.path ? fs.promises.unlink(item.path).catch(() => {}) : Promise.resolve()))
      );
    }
  });

  app.post('/api/files/:id/presign', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const file = db
        .prepare('SELECT * FROM files WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
        .get(req.params.id, req.user!.id) as FileRow | undefined;

      if (!file) {
        res.status(404).json({ error: 'File not found or unauthorized.' });
        return;
      }

      const disposition = req.body?.disposition === 'inline' ? 'inline' : 'attachment';
      const signed = await createPresignedObjectUrl(file, disposition, PRESIGN_TTL_SECONDS);

      if (disposition === 'attachment') {
        logActivity(req.user!.id, 'DOWNLOAD', file.original_name, 'Generated 60s presigned download URL');
      }

      res.json({
        url: signed.url,
        expiresAt: signed.expiresAt,
        expiresInSeconds: signed.expiresInSeconds,
        s3Key: file.s3_key,
        storageBackend: file.storage_backend,
      });
    } catch (err) {
      console.error('Presign error:', err);
      res.status(500).json({ error: 'Could not generate presigned URL.' });
    }
  });

  app.patch('/api/files/:id/star', requireAuth, (req: AuthedRequest, res: Response) => {
    const file = db
      .prepare('SELECT id, is_starred FROM files WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
      .get(req.params.id, req.user!.id) as { id: string; is_starred: number } | undefined;
    if (!file) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    const nextStarred = file.is_starred === 1 ? 0 : 1;
    db.prepare('UPDATE files SET is_starred = ? WHERE id = ? AND user_id = ?').run(
      nextStarred,
      file.id,
      req.user!.id
    );
    res.json({ isStarred: nextStarred === 1 });
  });

  app.patch('/api/files/:id/rename', requireAuth, (req: AuthedRequest, res: Response) => {
    const newName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (newName.length < 1 || newName.length > 140 || /[/\\]/.test(newName)) {
      res.status(400).json({ error: 'Please enter a valid file name (1-140 characters, no slashes).' });
      return;
    }

    const file = db
      .prepare('SELECT id, original_name FROM files WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
      .get(req.params.id, req.user!.id) as { id: string; original_name: string } | undefined;
    if (!file) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }

    db.prepare('UPDATE files SET original_name = ? WHERE id = ? AND user_id = ?').run(
      newName,
      file.id,
      req.user!.id
    );
    logActivity(req.user!.id, 'RENAME', newName, `Renamed from "${file.original_name}"`);
    res.json({ ok: true, name: newName });
  });

  app.patch('/api/files/:id/move', requireAuth, (req: AuthedRequest, res: Response) => {
    const file = db
      .prepare('SELECT id, original_name FROM files WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
      .get(req.params.id, req.user!.id) as { id: string; original_name: string } | undefined;
    if (!file) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }

    const folderId = typeof req.body?.folderId === 'string' && req.body.folderId.trim() ? req.body.folderId.trim() : null;
    let folderName = 'Root';
    if (folderId) {
      const folder = db
        .prepare('SELECT id, name FROM folders WHERE id = ? AND user_id = ?')
        .get(folderId, req.user!.id) as { id: string; name: string } | undefined;
      if (!folder) {
        res.status(400).json({ error: 'Target folder not found.' });
        return;
      }
      folderName = folder.name;
    }

    db.prepare('UPDATE files SET folder_id = ? WHERE id = ? AND user_id = ?').run(
      folderId,
      req.params.id,
      req.user!.id
    );
    logActivity(req.user!.id, 'MOVE', file.original_name, `Moved to ${folderName}`);
    res.json({ ok: true });
  });

  // Soft delete -> Move to Trash
  app.delete('/api/files/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const file = db
      .prepare('SELECT id, original_name FROM files WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
      .get(req.params.id, req.user!.id) as { id: string; original_name: string } | undefined;

    if (!file) {
      res.status(404).json({ error: 'File not found or already in Trash.' });
      return;
    }

    db.prepare('UPDATE files SET deleted_at = ? WHERE id = ? AND user_id = ?').run(
      new Date().toISOString(),
      file.id,
      req.user!.id
    );
    logActivity(req.user!.id, 'TRASH', file.original_name, 'Moved file to Trash');
    res.json({ ok: true });
  });

  app.post('/api/files/:id/restore', requireAuth, (req: AuthedRequest, res: Response) => {
    const file = db
      .prepare('SELECT id, original_name FROM files WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL')
      .get(req.params.id, req.user!.id) as { id: string; original_name: string } | undefined;

    if (!file) {
      res.status(404).json({ error: 'File not found in Trash.' });
      return;
    }

    db.prepare('UPDATE files SET deleted_at = NULL WHERE id = ? AND user_id = ?').run(
      file.id,
      req.user!.id
    );
    logActivity(req.user!.id, 'RESTORE', file.original_name, 'Restored file from Trash');
    res.json({ ok: true });
  });

  app.delete('/api/files/:id/permanent', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const file = db
        .prepare('SELECT * FROM files WHERE id = ? AND user_id = ?')
        .get(req.params.id, req.user!.id) as FileRow | undefined;

      if (!file) {
        res.status(404).json({ error: 'File not found or access denied.' });
        return;
      }

      await deleteObjectFromStorage(file.s3_key, file.storage_backend);
      db.prepare('DELETE FROM files WHERE id = ? AND user_id = ?').run(file.id, req.user!.id);
      logActivity(req.user!.id, 'DELETE_PERMANENT', file.original_name, 'Permanently purged object from S3 vault');
      res.json({ ok: true });
    } catch (err) {
      console.error('Permanent delete error:', err);
      res.status(500).json({ error: 'Failed to purge file from cloud storage.' });
    }
  });

  app.delete('/api/trash/empty', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const trashed = db
        .prepare('SELECT * FROM files WHERE user_id = ? AND deleted_at IS NOT NULL')
        .all(req.user!.id) as unknown as FileRow[];

      for (const file of trashed) {
        await deleteObjectFromStorage(file.s3_key, file.storage_backend);
        db.prepare('DELETE FROM files WHERE id = ? AND user_id = ?').run(file.id, req.user!.id);
      }

      if (trashed.length > 0) {
        logActivity(
          req.user!.id,
          'EMPTY_TRASH',
          `${trashed.length} files`,
          'Emptied Trash and reclaimed storage quota'
        );
      }
      res.json({ ok: true, deletedCount: trashed.length });
    } catch (err) {
      console.error('Empty trash error:', err);
      res.status(500).json({ error: 'Failed to empty Trash.' });
    }
  });

  app.get('/api/activity', requireAuth, (req: AuthedRequest, res: Response) => {
    const logs = db
      .prepare(
        `SELECT id, action, target_name, details, created_at
         FROM activity_logs
         WHERE user_id = ?
         ORDER BY created_at DESC
         LIMIT 100`
      )
      .all(req.user!.id);
    res.json({ logs });
  });

  app.get('/api/shares', requireAuth, (req: AuthedRequest, res: Response) => {
    const shares = db
      .prepare(
        `SELECT sl.id, sl.token, sl.file_id, sl.user_id, sl.permission, sl.is_active,
                sl.expires_at, sl.max_views, sl.access_count, sl.created_at,
                CASE WHEN sl.passcode_hash IS NOT NULL THEN 1 ELSE 0 END AS has_passcode,
                f.original_name, f.size_bytes, f.category, f.mime_type, f.s3_key
         FROM shared_links sl
         JOIN files f ON f.id = sl.file_id
         WHERE sl.user_id = ? AND f.deleted_at IS NULL
         ORDER BY sl.created_at DESC`
      )
      .all(req.user!.id);
    res.json({ shares });
  });

  app.post('/api/files/:id/share', requireAuth, (req: AuthedRequest, res: Response) => {
    const file = db
      .prepare('SELECT id, original_name FROM files WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
      .get(req.params.id, req.user!.id) as { id: string; original_name: string } | undefined;
    if (!file) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }

    const permission = req.body?.permission === 'view' ? 'view' : 'download';
    const isActive = req.body?.isActive === false ? 0 : 1;
    const expiresHours = typeof req.body?.expiresInHours === 'number' && req.body.expiresInHours > 0
      ? req.body.expiresInHours
      : null;
    const expiresAt = expiresHours ? new Date(Date.now() + expiresHours * 3600 * 1000).toISOString() : null;

    let maxViews: number | null = null;
    if (req.body?.maxViews !== null && req.body?.maxViews !== undefined) {
      const parsedMax = Number(req.body.maxViews);
      if (!Number.isInteger(parsedMax) || parsedMax < 1 || parsedMax > 1_000_000) {
        res.status(400).json({ error: 'Max views must be an integer between 1 and 1,000,000.' });
        return;
      }
      maxViews = parsedMax;
    }

    const rawPasscode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    const clearPasscode = req.body?.clearPasscode === true;
    if (rawPasscode && rawPasscode.length < 4) {
      res.status(400).json({ error: 'Share link passcode must be at least 4 characters.' });
      return;
    }

    const existing = db
      .prepare('SELECT * FROM shared_links WHERE file_id = ? AND user_id = ?')
      .get(req.params.id, req.user!.id) as ShareRow | undefined;

    if (existing) {
      const nextPasscodeHash = clearPasscode
        ? null
        : rawPasscode
          ? hashPassword(rawPasscode)
          : existing.passcode_hash;

      db.prepare(
        'UPDATE shared_links SET permission = ?, is_active = ?, expires_at = ?, passcode_hash = ?, max_views = ? WHERE id = ?'
      ).run(permission, isActive, expiresAt, nextPasscodeHash, maxViews, existing.id);

      const updated = db
        .prepare(
          `SELECT id, token, file_id, user_id, permission, is_active, expires_at, max_views, access_count, created_at,
                  CASE WHEN passcode_hash IS NOT NULL THEN 1 ELSE 0 END AS has_passcode
           FROM shared_links WHERE id = ?`
        )
        .get(existing.id);

      logActivity(
        req.user!.id,
        'SHARE_UPDATED',
        file.original_name,
        `${permission === 'download' ? 'View & Download' : 'View Only'}${nextPasscodeHash ? ' · Passcode Protected' : ''}${maxViews ? ` · Max ${maxViews} views` : ''}`
      );
      res.json({ share: updated });
      return;
    }

    const id = crypto.randomUUID();
    const token = crypto.randomBytes(12).toString('hex');
    const createdAt = new Date().toISOString();
    const passcodeHash = rawPasscode ? hashPassword(rawPasscode) : null;

    db.prepare(
      `INSERT INTO shared_links (id, token, file_id, user_id, permission, is_active, expires_at, passcode_hash, max_views, access_count, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
    ).run(id, token, req.params.id, req.user!.id, permission, isActive, expiresAt, passcodeHash, maxViews, createdAt);

    const created = db
      .prepare(
        `SELECT id, token, file_id, user_id, permission, is_active, expires_at, max_views, access_count, created_at,
                CASE WHEN passcode_hash IS NOT NULL THEN 1 ELSE 0 END AS has_passcode
         FROM shared_links WHERE id = ?`
      )
      .get(id);

    logActivity(
      req.user!.id,
      'SHARE_CREATED',
      file.original_name,
      `Created ${permission === 'download' ? 'downloadable' : 'view-only'} share link${passcodeHash ? ' with passcode' : ''}${maxViews ? ` (max ${maxViews} views)` : ''}`
    );
    res.status(201).json({ share: created });
  });

  app.delete('/api/shares/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const share = db
      .prepare(
        `SELECT sl.id, f.original_name
         FROM shared_links sl
         JOIN files f ON f.id = sl.file_id
         WHERE sl.id = ? AND sl.user_id = ?`
      )
      .get(req.params.id, req.user!.id) as { id: string; original_name: string } | undefined;

    if (!share) {
      res.status(404).json({ error: 'Share link not found.' });
      return;
    }

    db.prepare('DELETE FROM shared_links WHERE id = ? AND user_id = ?').run(req.params.id, req.user!.id);
    logActivity(req.user!.id, 'SHARE_REVOKED', share.original_name, 'Revoked external share link');
    res.json({ ok: true });
  });

  app.get('/api/shared/:token', publicShareRateLimiter, async (req: Request, res: Response) => {
    try {
      const share = db
        .prepare('SELECT * FROM shared_links WHERE token = ?')
        .get(req.params.token) as ShareRow | undefined;

      if (!share) {
        res.status(404).json({ error: 'Shared link does not exist or has been revoked.' });
        return;
      }

      if (share.is_active !== 1) {
        res.status(403).json({ error: 'Access denied. The file owner disabled this share link.' });
        return;
      }

      if (share.expires_at && new Date(share.expires_at).getTime() < Date.now()) {
        res.status(403).json({ error: 'This share link has expired.' });
        return;
      }

      if (share.max_views !== null && share.access_count >= share.max_views) {
        res.status(403).json({ error: 'This share link has reached its maximum view limit.' });
        return;
      }

      const file = db
        .prepare('SELECT * FROM files WHERE id = ? AND deleted_at IS NULL')
        .get(share.file_id) as FileRow | undefined;
      if (!file) {
        res.status(404).json({ error: 'Underlying file is unavailable or in Trash.' });
        return;
      }

      const owner = db.prepare('SELECT name FROM users WHERE id = ?').get(file.user_id) as
        | { name: string }
        | undefined;

      if (share.passcode_hash) {
        res.json({
          requiresPasscode: true,
          file: {
            originalName: file.original_name,
            sizeBytes: file.size_bytes,
            mimeType: file.mime_type,
            category: file.category,
            createdAt: file.created_at,
            ownerName: owner?.name || 'Cloud User',
          },
          permission: share.permission,
          expiresAt: share.expires_at,
          maxViews: share.max_views,
          accessCount: share.access_count,
          viewUrl: null,
          downloadUrl: null,
        });
        return;
      }

      const incremented = incrementShareAccessAtomically(share.id);
      if (!incremented) {
        res.status(403).json({ error: 'This share link has reached its maximum view limit or was disabled.' });
        return;
      }

      logThrottledShareAccess(
        file.user_id,
        share.id,
        file.original_name,
        'Public share link viewed',
        share.access_count === 0
      );

      const inlineSigned = await createPresignedObjectUrl(file, 'inline', PRESIGN_TTL_SECONDS);
      const downloadSigned =
        share.permission === 'download'
          ? await createPresignedObjectUrl(file, 'attachment', PRESIGN_TTL_SECONDS)
          : null;

      res.json({
        requiresPasscode: false,
        file: {
          originalName: file.original_name,
          sizeBytes: file.size_bytes,
          mimeType: file.mime_type,
          category: file.category,
          createdAt: file.created_at,
          ownerName: owner?.name || 'Cloud User',
        },
        permission: share.permission,
        expiresAt: share.expires_at,
        maxViews: share.max_views,
        accessCount: share.access_count + 1,
        viewUrl: inlineSigned.url,
        downloadUrl: downloadSigned?.url || null,
      });
    } catch (err) {
      console.error('Public share resolve error:', err);
      res.status(500).json({ error: 'Unable to resolve shared file.' });
    }
  });

  app.post('/api/shared/:token/unlock', unlockRateLimiter, async (req: Request, res: Response) => {
    try {
      const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
      const share = db
        .prepare('SELECT * FROM shared_links WHERE token = ?')
        .get(req.params.token) as ShareRow | undefined;

      if (!share || share.is_active !== 1) {
        res.status(403).json({ error: 'Shared link is invalid or disabled.' });
        return;
      }
      if (share.expires_at && new Date(share.expires_at).getTime() < Date.now()) {
        res.status(403).json({ error: 'This share link has expired.' });
        return;
      }
      if (share.max_views !== null && share.access_count >= share.max_views) {
        res.status(403).json({ error: 'This share link has reached its maximum view limit.' });
        return;
      }
      if (share.passcode_hash && !verifyPassword(passcode, share.passcode_hash)) {
        res.status(401).json({ error: 'Incorrect passcode. Please try again.' });
        return;
      }

      const file = db
        .prepare('SELECT * FROM files WHERE id = ? AND deleted_at IS NULL')
        .get(share.file_id) as FileRow | undefined;
      if (!file) {
        res.status(404).json({ error: 'Underlying file is unavailable.' });
        return;
      }

      const owner = db.prepare('SELECT name FROM users WHERE id = ?').get(file.user_id) as
        | { name: string }
        | undefined;

      const incremented = incrementShareAccessAtomically(share.id);
      if (!incremented) {
        res.status(403).json({ error: 'This share link has reached its maximum view limit or was disabled.' });
        return;
      }

      logThrottledShareAccess(
        file.user_id,
        share.id,
        file.original_name,
        'Passcode-protected share link unlocked',
        share.access_count === 0
      );

      const inlineSigned = await createPresignedObjectUrl(file, 'inline', PRESIGN_TTL_SECONDS);
      const downloadSigned =
        share.permission === 'download'
          ? await createPresignedObjectUrl(file, 'attachment', PRESIGN_TTL_SECONDS)
          : null;

      res.json({
        requiresPasscode: false,
        file: {
          originalName: file.original_name,
          sizeBytes: file.size_bytes,
          mimeType: file.mime_type,
          category: file.category,
          createdAt: file.created_at,
          ownerName: owner?.name || 'Cloud User',
        },
        permission: share.permission,
        expiresAt: share.expires_at,
        maxViews: share.max_views,
        accessCount: share.access_count + 1,
        viewUrl: inlineSigned.url,
        downloadUrl: downloadSigned?.url || null,
      });
    } catch (err) {
      console.error('Public share unlock error:', err);
      res.status(500).json({ error: 'Unable to unlock shared file.' });
    }
  });

  // Serves local S3-vault objects strictly via validated HMAC-SHA256 presigned parameters
  app.get('/api/s3-object/:fileId', objectAccessRateLimiter, (req: Request, res: Response) => {
    const fileId = req.params.fileId;
    const expiresRaw = typeof req.query.expires === 'string' ? req.query.expires : '';
    const disposition = req.query.disposition === 'inline' ? 'inline' : 'attachment';
    const sig = typeof req.query.sig === 'string' ? req.query.sig : '';

    const expiresMs = Number(expiresRaw);
    if (!Number.isFinite(expiresMs) || expiresMs < Date.now()) {
      res.status(403).json({ error: 'Presigned URL has expired.' });
      return;
    }

    const file = db
      .prepare('SELECT * FROM files WHERE id = ? AND deleted_at IS NULL')
      .get(fileId) as FileRow | undefined;
    if (!file) {
      res.status(404).json({ error: 'Object not found.' });
      return;
    }

    const expectedSig = signPresignedParams(file.id, expiresMs, disposition, file.s3_key);
    const sigBuf = Buffer.from(sig, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      res.status(403).json({ error: 'Invalid presigned URL signature.' });
      return;
    }

    try {
      const objectPath = resolveSafeBucketPath(file.s3_key);
      if (!fs.existsSync(objectPath)) {
        res.status(404).json({ error: 'Cloud object missing in bucket.' });
        return;
      }

      const safeDownloadName = sanitizeFilename(file.original_name);
      const ext = path.extname(safeDownloadName).toLowerCase();
      const rawMime = file.mime_type || 'application/octet-stream';
      const effectiveMime =
        disposition === 'inline' && (ext === '.html' || ext === '.htm')
          ? 'text/plain; charset=utf-8'
          : rawMime;

      res.setHeader('Content-Type', effectiveMime);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=30');
      if (disposition === 'inline' && (ext === '.svg' || ext === '.xml' || ext === '.html' || ext === '.htm')) {
        res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
      }
      res.setHeader(
        'Content-Disposition',
        `${disposition}; filename="${safeDownloadName}"`
      );
      res.sendFile(objectPath);
    } catch {
      res.status(400).json({ error: 'Invalid storage path.' });
    }
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err && typeof err === 'object' && 'code' in err) {
      const errCode = (err as { code?: string }).code;
      if (errCode === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'File exceeds maximum 50 MB upload size limit.' });
        return;
      }
      if (errCode === 'LIMIT_FILE_COUNT') {
        res.status(400).json({ error: 'You can upload up to 20 files per batch.' });
        return;
      }
    }
    console.error('Unhandled API error:', err);
    res.status(500).json({ error: 'Internal server error.' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NimbusVault Cloud File Storage running at http://localhost:${PORT}`);
    console.log(
      `Storage mode: ${IS_AWS_CONFIGURED ? `AWS S3 (${AWS_S3_BUCKET_NAME})` : 'Local S3-Compatible Vault (./storage/s3-bucket)'}`
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
