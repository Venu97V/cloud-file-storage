export interface User {
  id: string;
  name: string;
  email: string;
  quotaBytes: number;
}

export interface FolderItem {
  id: string;
  name: string;
  created_at: string;
}

export interface FileItem {
  id: string;
  user_id: string;
  folder_id: string | null;
  folder_name: string | null;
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
  active_shares: number;
}

export interface CategoryUsage {
  count: number;
  bytes: number;
}

export interface DashboardStats {
  totalFiles: number;
  starredCount: number;
  trashedCount: number;
  usedBytes: number;
  quotaBytes: number;
  activeShareCount: number;
  categoryUsage: Record<string, CategoryUsage>;
  storageMode: 'aws-s3' | 'local-s3-vault';
  bucketName: string;
  region: string;
}

export interface ShareItem {
  id: string;
  token: string;
  file_id: string;
  user_id: string;
  permission: 'download' | 'view';
  is_active: number;
  expires_at: string | null;
  max_views: number | null;
  has_passcode: number;
  access_count: number;
  created_at: string;
  original_name?: string;
  size_bytes?: number;
  category?: string;
  mime_type?: string;
  s3_key?: string;
}

export interface PresignResponse {
  url: string;
  expiresAt: string;
  expiresInSeconds: number;
  s3Key: string;
  storageBackend: string;
}

export interface PublicShareResponse {
  requiresPasscode?: boolean;
  file: {
    originalName: string;
    sizeBytes: number;
    mimeType: string;
    category: string;
    createdAt: string;
    ownerName: string;
  };
  permission: 'download' | 'view';
  expiresAt: string | null;
  maxViews?: number | null;
  accessCount?: number;
  viewUrl: string | null;
  downloadUrl: string | null;
}

export interface ActivityLogItem {
  id: string;
  action: string;
  target_name: string;
  details: string;
  created_at: string;
}
