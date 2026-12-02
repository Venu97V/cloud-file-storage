import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CloudUpload,
  Folder,
  FolderPlus,
  Search,
  FileText,
  Image as ImageIcon,
  Film,
  Code2,
  Download,
  Share2,
  Trash2,
  Eye,
  LogOut,
  HardDrive,
  Menu,
  X,
  FolderInput,
  ExternalLink,
  Layers,
  Clock,
  Link2,
  Star,
  RotateCcw,
  Pencil,
  Activity,
  Lock,
  Check,
  AlertCircle,
  Plus,
} from 'lucide-react';
import type {
  ActivityLogItem,
  DashboardStats,
  FileItem,
  FolderItem,
  ShareItem,
  User,
} from '../types';
import { formatBytes, formatDate, formatDateTime } from '../utils/format';
import { FilePreviewModal } from './FilePreviewModal';
import { ShareModal } from './ShareModal';
import { ArchitectureView } from './ArchitectureView';
import { StorageBreakdownChart } from './StorageBreakdownChart';

interface DashboardProps {
  user: User;
  token: string;
  onLogout: () => void;
  onOpenPublicShare: (shareToken: string) => void;
}

type ActiveNav = 'drive' | 'starred' | 'recent' | 'shares' | 'trash' | 'activity' | 'architecture';
type CategoryFilter = 'All' | 'Documents' | 'Images' | 'Videos' | 'Code & Archives';
type SortKey = 'newest' | 'name' | 'size';

interface UploadQueueItem {
  id: string;
  file: File;
  folderId: string | null;
  folderName: string;
  progress: number;
  status: 'queued' | 'uploading' | 'completed' | 'error';
  error?: string;
}

const MAX_CONCURRENT_UPLOADS = 3;

export const Dashboard: React.FC<DashboardProps> = ({
  user,
  token,
  onLogout,
  onOpenPublicShare,
}) => {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [files, setFiles] = useState<FileItem[]>([]);
  const [trashedFiles, setTrashedFiles] = useState<FileItem[]>([]);
  const [shares, setShares] = useState<ShareItem[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [activeNav, setActiveNav] = useState<ActiveNav>('drive');
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('newest');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Upload states
  const [dragActive, setDragActive] = useState(false);
  const [uploadItems, setUploadItems] = useState<UploadQueueItem[]>([]);
  const pendingQueueRef = useRef<UploadQueueItem[]>([]);
  const activeWorkersRef = useRef<number>(0);
  const xhrMapRef = useRef<Map<string, XMLHttpRequest>>(new Map());
  const batchStatsRef = useRef<{ completed: number; failed: number }>({ completed: 0, failed: 0 });
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef<number>(0);

  // Folder creation
  const [showNewFolderInput, setShowNewFolderInput] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);

  // Modals
  const [previewFile, setPreviewFile] = useState<FileItem | null>(null);
  const [shareModalFile, setShareModalFile] = useState<FileItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<FileItem | null>(null);
  const [emptyTrashConfirm, setEmptyTrashConfirm] = useState(false);
  const [moveTarget, setMoveTarget] = useState<FileItem | null>(null);
  const [moveFolderChoice, setMoveFolderChoice] = useState<string>('');
  const [renameTarget, setRenameTarget] = useState<FileItem | null>(null);
  const [renameValue, setRenameValue] = useState<string>('');
  const [deleting, setDeleting] = useState(false);

  function showToast(type: 'success' | 'error', message: string) {
    setToast({ type, message });
    setTimeout(() => {
      setToast((current) => (current?.message === message ? null : current));
    }, 3500);
  }

  const fetchDashboardData = useCallback(async () => {
    try {
      const [dashRes, sharesRes, activityRes] = await Promise.all([
        fetch('/api/dashboard', {
          headers: { Authorization: `Bearer ${token}` },
        }),
        fetch('/api/shares', {
          headers: { Authorization: `Bearer ${token}` },
        }),
        fetch('/api/activity', {
          headers: { Authorization: `Bearer ${token}` },
        }),
      ]);

      if (dashRes.status === 401) {
        onLogout();
        return;
      }

      const dashData = await dashRes.json();
      if (!dashRes.ok) {
        throw new Error(dashData.error || 'Failed to load cloud drive.');
      }

      setStats(dashData.stats);
      setFolders(dashData.folders);
      setFiles(dashData.files);
      setTrashedFiles(dashData.trashedFiles || []);

      if (sharesRes.ok) {
        const sharesData = await sharesRes.json();
        setShares(sharesData.shares || []);
      }
      if (activityRes.ok) {
        const activityData = await activityRes.json();
        setActivityLogs(activityData.logs || []);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch cloud drive data.');
    } finally {
      setLoading(false);
    }
  }, [token, onLogout]);

  useEffect(() => {
    fetchDashboardData();
  }, [fetchDashboardData]);

  useEffect(() => {
    const preventWindowDrop = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes('Files')) {
        e.preventDefault();
      }
    };
    window.addEventListener('dragover', preventWindowDrop);
    window.addEventListener('drop', preventWindowDrop);
    return () => {
      window.removeEventListener('dragover', preventWindowDrop);
      window.removeEventListener('drop', preventWindowDrop);
    };
  }, []);

  function hasDraggedFiles(e: React.DragEvent): boolean {
    return Array.from(e.dataTransfer?.types || []).includes('Files');
  }

  function handleDashboardDragEnter(e: React.DragEvent) {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setDragActive(true);
  }

  function handleDashboardDragOver(e: React.DragEvent) {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }

  function handleDashboardDragLeave(e: React.DragEvent) {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setDragActive(false);
    }
  }

  function handleDashboardDrop(e: React.DragEvent) {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    dragDepthRef.current = 0;
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleFilesSelected(e.dataTransfer.files);
    }
  }

  const updateQueueItem = useCallback((id: string, patch: Partial<UploadQueueItem>) => {
    setUploadItems((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }, []);

  const uploadQueuedItem = useCallback(
    (item: UploadQueueItem): Promise<boolean> => {
      return new Promise((resolve) => {
        const formData = new FormData();
        formData.append('file', item.file);
        if (item.folderId) {
          formData.append('folderId', item.folderId);
        }

        const xhr = new XMLHttpRequest();
        xhrMapRef.current.set(item.id, xhr);
        xhr.open('POST', '/api/files/upload');
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);

        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable) {
            const pct = Math.min(99, Math.round((event.loaded / event.total) * 100));
            updateQueueItem(item.id, { progress: pct });
          }
        };

        xhr.onload = () => {
          xhrMapRef.current.delete(item.id);
          if (xhr.status >= 200 && xhr.status < 300) {
            updateQueueItem(item.id, { status: 'completed', progress: 100, error: undefined });
            resolve(true);
          } else {
            let msg = 'Upload failed.';
            try {
              const parsed = JSON.parse(xhr.responseText);
              if (parsed.error) msg = parsed.error;
            } catch {
              // ignore JSON parse errors
            }
            updateQueueItem(item.id, { status: 'error', error: msg });
            resolve(false);
          }
        };

        xhr.onerror = () => {
          xhrMapRef.current.delete(item.id);
          updateQueueItem(item.id, { status: 'error', error: 'Network error during upload.' });
          resolve(false);
        };

        xhr.onabort = () => {
          xhrMapRef.current.delete(item.id);
          resolve(false);
        };

        xhr.send(formData);
      });
    },
    [token, updateQueueItem]
  );

  const pumpUploadQueue = useCallback(() => {
    while (activeWorkersRef.current < MAX_CONCURRENT_UPLOADS && pendingQueueRef.current.length > 0) {
      const nextItem = pendingQueueRef.current.shift();
      if (!nextItem) break;

      activeWorkersRef.current += 1;
      updateQueueItem(nextItem.id, { status: 'uploading', progress: 0, error: undefined });

      void uploadQueuedItem(nextItem).then(async (succeeded) => {
        activeWorkersRef.current -= 1;
        if (succeeded) {
          batchStatsRef.current.completed += 1;
          await fetchDashboardData();
        } else {
          batchStatsRef.current.failed += 1;
        }

        if (pendingQueueRef.current.length > 0) {
          pumpUploadQueue();
        } else if (activeWorkersRef.current === 0) {
          const { completed, failed } = batchStatsRef.current;
          batchStatsRef.current = { completed: 0, failed: 0 };
          if (completed > 0 && failed === 0) {
            showToast(
              'success',
              `Uploaded ${completed} ${completed === 1 ? 'file' : 'files'} to cloud storage.`
            );
          } else if (completed > 0 && failed > 0) {
            showToast('error', `Uploaded ${completed} files; ${failed} failed.`);
          } else if (failed > 0) {
            showToast('error', `Failed to upload ${failed} ${failed === 1 ? 'file' : 'files'}.`);
          }
        }
      });
    }
  }, [fetchDashboardData, updateQueueItem, uploadQueuedItem]);

  function handleFilesSelected(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;

    const targetFolderId = activeNav === 'drive' ? selectedFolderId : null;
    const targetFolderName =
      targetFolderId ? folders.find((f) => f.id === targetFolderId)?.name || 'Folder' : 'Root';

    const newItems: UploadQueueItem[] = Array.from(fileList).map((file, idx) => ({
      id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 8)}`,
      file,
      folderId: targetFolderId,
      folderName: targetFolderName,
      progress: 0,
      status: 'queued',
    }));

    pendingQueueRef.current.push(...newItems);
    setUploadItems((prev) => [...newItems, ...prev]);
    if (fileInputRef.current) fileInputRef.current.value = '';
    pumpUploadQueue();
  }

  function handleRetryUpload(itemId: string) {
    const target = uploadItems.find((item) => item.id === itemId && item.status === 'error');
    if (!target) return;
    const resetItem: UploadQueueItem = { ...target, status: 'queued', progress: 0, error: undefined };
    pendingQueueRef.current.push(resetItem);
    updateQueueItem(itemId, { status: 'queued', progress: 0, error: undefined });
    pumpUploadQueue();
  }

  function handleRetryAllFailed() {
    const failedItems = uploadItems.filter((item) => item.status === 'error');
    if (failedItems.length === 0) return;
    for (const item of failedItems) {
      pendingQueueRef.current.push({ ...item, status: 'queued', progress: 0, error: undefined });
      updateQueueItem(item.id, { status: 'queued', progress: 0, error: undefined });
    }
    pumpUploadQueue();
  }

  function handleCancelOrRemoveUpload(itemId: string) {
    pendingQueueRef.current = pendingQueueRef.current.filter((item) => item.id !== itemId);
    const activeXhr = xhrMapRef.current.get(itemId);
    if (activeXhr) {
      activeXhr.abort();
      xhrMapRef.current.delete(itemId);
    }
    setUploadItems((prev) => prev.filter((item) => item.id !== itemId));
  }

  function handleClearFinishedUploads() {
    setUploadItems((prev) => prev.filter((item) => item.status === 'queued' || item.status === 'uploading'));
  }

  async function handleDownload(file: FileItem) {
    try {
      const res = await fetch(`/api/files/${encodeURIComponent(file.id)}/presign`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ disposition: 'attachment' }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast('error', data.error || 'Could not generate download link.');
        return;
      }

      const anchor = document.createElement('a');
      anchor.href = data.url;
      anchor.download = file.original_name;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      showToast('success', `Downloading "${file.original_name}" via presigned URL.`);
    } catch {
      showToast('error', 'Download failed.');
    }
  }

  async function handleMoveToTrash(file: FileItem) {
    try {
      const res = await fetch(`/api/files/${encodeURIComponent(file.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) {
        showToast('error', data.error || 'Failed to move file to Trash.');
        return;
      }
      showToast('success', `Moved "${file.original_name}" to Trash.`);
      await fetchDashboardData();
    } catch {
      showToast('error', 'Network error while moving file to Trash.');
    }
  }

  async function handleRestoreFile(file: FileItem) {
    try {
      const res = await fetch(`/api/files/${encodeURIComponent(file.id)}/restore`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        showToast('error', 'Could not restore file.');
        return;
      }
      showToast('success', `Restored "${file.original_name}".`);
      await fetchDashboardData();
    } catch {
      showToast('error', 'Network error while restoring file.');
    }
  }

  async function handleConfirmPermanentDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/files/${encodeURIComponent(deleteTarget.id)}/permanent`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) {
        showToast('error', data.error || 'Failed to delete file.');
        return;
      }
      showToast('success', `Permanently purged "${deleteTarget.original_name}" from cloud storage.`);
      setDeleteTarget(null);
      await fetchDashboardData();
    } catch {
      showToast('error', 'Network error while deleting file.');
    } finally {
      setDeleting(false);
    }
  }

  async function handleEmptyTrash() {
    setDeleting(true);
    try {
      const res = await fetch('/api/trash/empty', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        showToast('error', 'Could not empty Trash.');
        return;
      }
      setEmptyTrashConfirm(false);
      showToast('success', 'Trash emptied and storage quota reclaimed.');
      await fetchDashboardData();
    } catch {
      showToast('error', 'Network error while emptying Trash.');
    } finally {
      setDeleting(false);
    }
  }

  async function handleToggleStar(file: FileItem) {
    try {
      const res = await fetch(`/api/files/${encodeURIComponent(file.id)}/star`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        showToast('error', 'Could not update star status.');
        return;
      }
      await fetchDashboardData();
    } catch {
      showToast('error', 'Network error.');
    }
  }

  async function handleRenameFile(e: React.FormEvent) {
    e.preventDefault();
    if (!renameTarget) return;
    const trimmed = renameValue.trim();
    if (!trimmed) return;
    try {
      const res = await fetch(`/api/files/${encodeURIComponent(renameTarget.id)}/rename`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast('error', data.error || 'Could not rename file.');
        return;
      }
      showToast('success', `Renamed file to "${data.name}".`);
      setRenameTarget(null);
      await fetchDashboardData();
    } catch {
      showToast('error', 'Network error while renaming file.');
    }
  }

  async function handleCreateFolder(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    setCreatingFolder(true);
    try {
      const res = await fetch('/api/folders', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast('error', data.error || 'Could not create folder.');
        return;
      }
      setNewFolderName('');
      setShowNewFolderInput(false);
      await fetchDashboardData();
      setActiveNav('drive');
      setSelectedFolderId(data.folder.id);
      showToast('success', `Created folder "${data.folder.name}".`);
    } catch {
      showToast('error', 'Failed to create folder.');
    } finally {
      setCreatingFolder(false);
    }
  }

  async function handleDeleteFolder(folder: FolderItem) {
    try {
      const res = await fetch(`/api/folders/${encodeURIComponent(folder.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        showToast('error', 'Could not remove folder.');
        return;
      }
      if (selectedFolderId === folder.id) {
        setSelectedFolderId(null);
      }
      showToast('success', `Removed folder "${folder.name}". Files moved to root.`);
      await fetchDashboardData();
    } catch {
      showToast('error', 'Network error while deleting folder.');
    }
  }

  async function handleMoveFile(e: React.FormEvent) {
    e.preventDefault();
    if (!moveTarget) return;
    try {
      const res = await fetch(`/api/files/${encodeURIComponent(moveTarget.id)}/move`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ folderId: moveFolderChoice || null }),
      });
      if (!res.ok) {
        showToast('error', 'Could not move file.');
        return;
      }
      showToast('success', `Moved "${moveTarget.original_name}".`);
      setMoveTarget(null);
      await fetchDashboardData();
    } catch {
      showToast('error', 'Network error while moving file.');
    }
  }

  async function handleRevokeShare(shareId: string) {
    try {
      const res = await fetch(`/api/shares/${encodeURIComponent(shareId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        showToast('error', 'Failed to revoke share link.');
        return;
      }
      showToast('success', 'Share link revoked.');
      await fetchDashboardData();
    } catch {
      showToast('error', 'Network error while revoking share link.');
    }
  }

  const activeFolder = useMemo(
    () => folders.find((f) => f.id === selectedFolderId) || null,
    [folders, selectedFolderId]
  );

  const filteredFiles = useMemo(() => {
    let list = [...files];

    if (activeNav === 'starred') {
      list = list.filter((f) => f.is_starred === 1);
    }

    if (activeNav === 'drive' && selectedFolderId) {
      list = list.filter((f) => f.folder_id === selectedFolderId);
    }

    if (categoryFilter !== 'All') {
      list = list.filter((f) => f.category === categoryFilter);
    }

    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      list = list.filter(
        (f) =>
          f.original_name.toLowerCase().includes(q) ||
          f.mime_type.toLowerCase().includes(q) ||
          f.category.toLowerCase().includes(q) ||
          (f.folder_name && f.folder_name.toLowerCase().includes(q))
      );
    }

    if (sortBy === 'name') {
      list.sort((a, b) => a.original_name.localeCompare(b.original_name));
    } else if (sortBy === 'size') {
      list.sort((a, b) => b.size_bytes - a.size_bytes);
    } else {
      list.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    }

    if (activeNav === 'recent') {
      list = list.slice(0, 10);
    }

    return list;
  }, [files, activeNav, selectedFolderId, categoryFilter, searchQuery, sortBy]);

  const quotaPct = stats
    ? Math.min(100, Math.round((stats.usedBytes / stats.quotaBytes) * 100))
    : 0;

  function renderFileIcon(category: string) {
    if (category === 'Images') return <ImageIcon className="w-4 h-4 text-blue-600 shrink-0" />;
    if (category === 'Videos') return <Film className="w-4 h-4 text-amber-600 shrink-0" />;
    if (category === 'Code & Archives') return <Code2 className="w-4 h-4 text-slate-600 shrink-0" />;
    return <FileText className="w-4 h-4 text-emerald-600 shrink-0" />;
  }

  const breadcrumbLabel = useMemo(() => {
    if (activeNav === 'starred') return 'Starred Files';
    if (activeNav === 'shares') return 'Shared Links';
    if (activeNav === 'trash') return 'Trash';
    if (activeNav === 'activity') return 'Activity Log';
    if (activeNav === 'architecture') return 'System Architecture';
    if (activeNav === 'recent') return 'Recent Uploads';
    if (activeFolder) return `My Cloud Drive / ${activeFolder.name}`;
    return 'My Cloud Drive';
  }, [activeNav, activeFolder]);

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200 w-64">
      <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
        <span className="text-lg font-bold tracking-tight text-slate-900">NimbusVault</span>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Close navigation"
          className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 rounded"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
        <nav className="space-y-1" aria-label="Workspace navigation">
          <button
            type="button"
            onClick={() => {
              setActiveNav('drive');
              setSelectedFolderId(null);
              setMobileMenuOpen(false);
            }}
            className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
              activeNav === 'drive' && !selectedFolderId
                ? 'bg-blue-50 text-blue-700'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <HardDrive className="w-4 h-4 shrink-0" />
            <span>My Cloud Drive</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveNav('starred');
              setSelectedFolderId(null);
              setMobileMenuOpen(false);
            }}
            className={`w-full flex items-center justify-between px-3 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
              activeNav === 'starred'
                ? 'bg-blue-50 text-blue-700'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Star className="w-4 h-4 shrink-0" />
              <span>Starred</span>
            </span>
            <span className="font-mono tabular-nums text-[11px] text-slate-500">
              {stats?.starredCount ?? 0}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveNav('recent');
              setSelectedFolderId(null);
              setMobileMenuOpen(false);
            }}
            className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
              activeNav === 'recent'
                ? 'bg-blue-50 text-blue-700'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Clock className="w-4 h-4 shrink-0" />
            <span>Recent Uploads</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveNav('shares');
              setSelectedFolderId(null);
              setMobileMenuOpen(false);
            }}
            className={`w-full flex items-center justify-between px-3 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
              activeNav === 'shares'
                ? 'bg-blue-50 text-blue-700'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Link2 className="w-4 h-4 shrink-0" />
              <span>Shared Links</span>
            </span>
            <span className="font-mono tabular-nums text-[11px] text-slate-500">
              {stats?.activeShareCount ?? 0}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveNav('trash');
              setSelectedFolderId(null);
              setMobileMenuOpen(false);
            }}
            className={`w-full flex items-center justify-between px-3 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
              activeNav === 'trash'
                ? 'bg-blue-50 text-blue-700'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Trash2 className="w-4 h-4 shrink-0" />
              <span>Trash</span>
            </span>
            <span className="font-mono tabular-nums text-[11px] text-slate-500">
              {stats?.trashedCount ?? 0}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveNav('activity');
              setSelectedFolderId(null);
              setMobileMenuOpen(false);
            }}
            className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
              activeNav === 'activity'
                ? 'bg-blue-50 text-blue-700'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Activity className="w-4 h-4 shrink-0" />
            <span>Activity Log</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveNav('architecture');
              setSelectedFolderId(null);
              setMobileMenuOpen(false);
            }}
            className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
              activeNav === 'architecture'
                ? 'bg-blue-50 text-blue-700'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Layers className="w-4 h-4 shrink-0" />
            <span>System Architecture</span>
          </button>
        </nav>

        {/* Folders Section */}
        <div className="space-y-2 pt-4 border-t border-slate-200">
          <div className="px-3 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Folders</span>
            <button
              type="button"
              onClick={() => setShowNewFolderInput(!showNewFolderInput)}
              aria-label="Create new folder"
              className="p-1 text-slate-500 hover:text-blue-600 rounded cursor-pointer"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
          </div>

          {showNewFolderInput && (
            <form onSubmit={handleCreateFolder} className="px-2 space-y-1.5">
              <input
                type="text"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="Folder name..."
                autoFocus
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <div className="flex items-center gap-1.5">
                <button
                  type="submit"
                  disabled={creatingFolder}
                  className="flex-1 py-1 text-[11px] font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded cursor-pointer"
                >
                  Create
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowNewFolderInput(false);
                    setNewFolderName('');
                  }}
                  className="py-1 px-2 text-[11px] font-medium text-slate-600 hover:bg-slate-100 rounded cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          <div className="space-y-0.5">
            {folders.length === 0 ? (
              <p className="px-3 py-1 text-xs text-slate-400">No folders yet</p>
            ) : (
              folders.map((folder) => {
                const count = files.filter((f) => f.folder_id === folder.id).length;
                const isSelected = activeNav === 'drive' && selectedFolderId === folder.id;
                return (
                  <div
                    key={folder.id}
                    className={`group flex items-center justify-between px-3 py-1.5 rounded-lg text-xs transition-colors ${
                      isSelected
                        ? 'bg-blue-50 text-blue-700 font-semibold'
                        : 'text-slate-700 hover:bg-slate-100 font-medium'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setActiveNav('drive');
                        setSelectedFolderId(folder.id);
                        setMobileMenuOpen(false);
                      }}
                      className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <Folder className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{folder.name}</span>
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[11px] font-mono tabular-nums text-slate-400">
                        {count}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDeleteFolder(folder)}
                        aria-label={`Delete folder ${folder.name}`}
                        className="opacity-0 group-hover:opacity-100 p-0.5 text-slate-400 hover:text-red-600 transition-opacity cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Quota & Account Footer */}
      <div className="p-4 border-t border-slate-200 space-y-4 bg-slate-50/70">
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-700">Cloud Storage</span>
            <span className="font-mono tabular-nums text-slate-600">{quotaPct}%</span>
          </div>
          <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
            <div
              className={`h-full transition-all ${
                quotaPct >= 85 ? 'bg-amber-600' : 'bg-blue-600'
              }`}
              style={{ width: `${Math.max(quotaPct, stats && stats.usedBytes > 0 ? 2 : 0)}%` }}
            />
          </div>
          <p className="text-[11px] text-slate-500 font-mono tabular-nums">
            {formatBytes(stats?.usedBytes ?? 0)} / {formatBytes(stats?.quotaBytes ?? user.quotaBytes)}
          </p>
        </div>

        <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-900 truncate">{user.name}</p>
            <p className="text-[11px] text-slate-500 truncate">{user.email}</p>
          </div>
          <button
            type="button"
            onClick={onLogout}
            title="Sign Out"
            aria-label="Sign Out"
            className="p-2 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div
      onDragEnter={handleDashboardDragEnter}
      onDragOver={handleDashboardDragOver}
      onDragLeave={handleDashboardDragLeave}
      onDrop={handleDashboardDrop}
      className="min-h-screen bg-slate-50 text-slate-900 flex relative"
    >
      {/* Full-Dashboard Drag-and-Drop Overlay */}
      {dragActive && (
        <div
          aria-live="polite"
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] p-6 flex items-center justify-center pointer-events-none"
        >
          <div className="bg-white border-2 border-dashed border-blue-600 rounded-2xl px-10 py-10 max-w-md w-full text-center space-y-3 shadow-lg">
            <div className="w-12 h-12 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto">
              <CloudUpload className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <p className="text-base font-bold text-slate-900">
                Drop files to upload to S3 storage
              </p>
              <p className="text-xs text-slate-600">
                Destination:{' '}
                <span className="font-semibold text-slate-900">
                  {activeFolder && activeNav === 'drive' ? activeFolder.name : 'Root (My Cloud Drive)'}
                </span>
                {' · '}
                {stats?.storageMode === 'aws-s3' ? `AWS S3 (${stats.bucketName})` : 'Local S3 Vault'}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Desktop Sidebar */}
      <aside className="hidden lg:block shrink-0">{sidebarContent}</aside>

      {/* Mobile Sidebar Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative z-10">{sidebarContent}</div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract */}
        <header className="bg-white border-b border-slate-200 px-4 sm:px-8 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open menu"
              className="lg:hidden p-2 text-slate-600 hover:bg-slate-100 rounded-lg"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-sm sm:text-base font-bold text-slate-900 truncate">
              {breadcrumbLabel}
            </h1>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => handleFilesSelected(e.target.files)}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <CloudUpload className="w-3.5 h-3.5" />
              <span>Upload Files</span>
            </button>
          </div>
        </header>

        {/* Toast Banner */}
        {toast && (
          <div className="px-4 sm:px-8 pt-4">
            <div
              role="status"
              className={`px-4 py-2.5 rounded-lg border text-xs font-medium flex items-center justify-between ${
                toast.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-red-50 border-red-200 text-red-800'
              }`}
            >
              <span>{toast.message}</span>
              <button
                type="button"
                onClick={() => setToast(null)}
                className="text-current opacity-70 hover:opacity-100 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-8 max-w-6xl w-full mx-auto space-y-6">
          {error && (
            <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700">
              {error}
            </div>
          )}

          {uploadItems.length > 0 && (
            <section
              aria-label="Multi-file upload queue"
              className="bg-white border border-slate-200 rounded-xl overflow-hidden"
            >
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/80 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <CloudUpload className="w-4 h-4 text-blue-600 shrink-0" />
                  <h2 className="text-xs font-bold text-slate-900">
                    Multi-File Upload Queue
                  </h2>
                  <span className="text-xs font-mono tabular-nums text-slate-500">
                    {uploadItems.filter((i) => i.status === 'completed').length} / {uploadItems.length} uploaded
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-2.5 py-1 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md transition-colors inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add More Files</span>
                  </button>

                  {uploadItems.some((i) => i.status === 'error') && (
                    <button
                      type="button"
                      onClick={handleRetryAllFailed}
                      className="px-2.5 py-1 text-[11px] font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 rounded-md transition-colors inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Retry Failed</span>
                    </button>
                  )}

                  {uploadItems.some((i) => i.status === 'completed' || i.status === 'error') && (
                    <button
                      type="button"
                      onClick={handleClearFinishedUploads}
                      className="px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 rounded-md transition-colors cursor-pointer"
                    >
                      Clear Finished
                    </button>
                  )}
                </div>
              </div>

              <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
                {uploadItems.map((item) => (
                  <div key={item.id} className="px-4 py-2.5 flex items-center justify-between gap-4">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-900 truncate">{item.file.name}</span>
                        <span className="text-[11px] font-mono tabular-nums text-slate-500 shrink-0">
                          {formatBytes(item.file.size)} · {item.folderName}
                        </span>
                      </div>

                      <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className={`h-full transition-all ${
                            item.status === 'error'
                              ? 'bg-red-600'
                              : item.status === 'completed'
                                ? 'bg-emerald-600'
                                : 'bg-blue-600'
                          }`}
                          style={{
                            width: `${
                              item.status === 'completed'
                                ? 100
                                : item.status === 'error'
                                  ? 100
                                  : item.progress
                            }%`,
                          }}
                        />
                      </div>

                      {item.status === 'error' && item.error && (
                        <p className="text-[11px] text-red-600">{item.error}</p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {item.status === 'completed' ? (
                        <span className="text-[11px] font-semibold text-emerald-700 inline-flex items-center gap-1">
                          <Check className="w-3.5 h-3.5" />
                          <span>Done</span>
                        </span>
                      ) : item.status === 'error' ? (
                        <button
                          type="button"
                          onClick={() => handleRetryUpload(item.id)}
                          className="text-[11px] font-semibold text-red-700 hover:text-red-900 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <AlertCircle className="w-3.5 h-3.5" />
                          <span>Retry</span>
                        </button>
                      ) : (
                        <span className="text-[11px] font-mono tabular-nums font-semibold text-blue-700 w-16 text-right">
                          {item.status === 'queued' ? 'Queued' : `${item.progress}%`}
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={() => handleCancelOrRemoveUpload(item.id)}
                        aria-label={`Remove ${item.file.name} from upload queue`}
                        className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {activeNav === 'architecture' && stats ? (
            <ArchitectureView stats={stats} files={files} />
          ) : activeNav === 'trash' ? (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <h2 className="text-lg font-bold text-slate-900">Trash & Deleted Objects</h2>
                  <p className="text-xs text-slate-500">
                    Restore deleted files back to your drive or permanently purge them from S3 storage to reclaim quota.
                  </p>
                </div>
                {trashedFiles.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setEmptyTrashConfirm(true)}
                    className="px-3.5 py-2 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Empty Trash
                  </button>
                )}
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                        <th className="py-3 px-4">File Name</th>
                        <th className="py-3 px-4">Category</th>
                        <th className="py-3 px-4 text-right">Size</th>
                        <th className="py-3 px-4">Deleted On</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {trashedFiles.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-12 text-center text-slate-500">
                            Trash is empty. Deleted files are held here before permanent S3 object removal.
                          </td>
                        </tr>
                      ) : (
                        trashedFiles.map((file) => (
                          <tr key={file.id} className="hover:bg-slate-50/70">
                            <td className="py-3 px-4 font-semibold text-slate-900">
                              <span className="flex items-center gap-2.5">
                                {renderFileIcon(file.category)}
                                <span className="truncate max-w-[240px]">{file.original_name}</span>
                              </span>
                            </td>
                            <td className="py-3 px-4 text-slate-500">{file.category}</td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                              {formatBytes(file.size_bytes)}
                            </td>
                            <td className="py-3 px-4 text-slate-500 tabular-nums">
                              {file.deleted_at ? formatDate(file.deleted_at) : '—'}
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleRestoreFile(file)}
                                  className="px-2.5 py-1 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded transition-colors cursor-pointer inline-flex items-center gap-1"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>Restore</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeleteTarget(file)}
                                  className="px-2.5 py-1 text-[11px] font-semibold text-red-700 bg-red-50 hover:bg-red-100 rounded transition-colors cursor-pointer"
                                >
                                  Delete Forever
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : activeNav === 'activity' ? (
            <div className="space-y-4">
              <div className="space-y-1">
                <h2 className="text-lg font-bold text-slate-900">Cloud Activity Audit Log</h2>
                <p className="text-xs text-slate-500">
                  Chronological record of uploads, presigned downloads, renames, trash actions, and external share events.
                </p>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                        <th className="py-3 px-4">Timestamp</th>
                        <th className="py-3 px-4">Event</th>
                        <th className="py-3 px-4">File / Target</th>
                        <th className="py-3 px-4">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {activityLogs.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="py-12 text-center text-slate-500">
                            No activity recorded yet. Upload, share, or download a file to populate the audit trail.
                          </td>
                        </tr>
                      ) : (
                        activityLogs.map((log) => (
                          <tr key={log.id} className="hover:bg-slate-50/70">
                            <td className="py-3 px-4 text-slate-500 font-mono text-[11px] tabular-nums whitespace-nowrap">
                              {formatDateTime(log.created_at)}
                            </td>
                            <td className="py-3 px-4 font-semibold text-slate-800 whitespace-nowrap">
                              {log.action.replace(/_/g, ' ')}
                            </td>
                            <td className="py-3 px-4 font-medium text-slate-900 max-w-[200px] truncate">
                              {log.target_name}
                            </td>
                            <td className="py-3 px-4 text-slate-600">{log.details}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : activeNav === 'shares' ? (
            <div className="space-y-4">
              <div className="space-y-1">
                <h2 className="text-lg font-bold text-slate-900">Shared Links & Access Control</h2>
                <p className="text-xs text-slate-500">
                  Manage public share tokens, permission scopes, passcode locks, and instant revocation.
                </p>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                        <th className="py-3 px-4">File Name</th>
                        <th className="py-3 px-4">Permission & Security</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4 text-right">Views</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {shares.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-10 text-center text-slate-500">
                            No shared links created yet. Click the Share button on any file in My Cloud Drive.
                          </td>
                        </tr>
                      ) : (
                        shares.map((s) => {
                          const isExpired =
                            s.expires_at !== null && new Date(s.expires_at).getTime() < Date.now();
                          const isExhausted =
                            s.max_views !== null && s.access_count >= s.max_views;
                          const statusText =
                            s.is_active !== 1
                              ? 'Paused'
                              : isExpired
                                ? 'Expired'
                                : isExhausted
                                  ? 'Limit Reached'
                                  : 'Active';

                          return (
                            <tr key={s.id} className="hover:bg-slate-50/70">
                              <td className="py-3 px-4 font-medium text-slate-900">
                                {s.original_name || 'File'}
                              </td>
                              <td className="py-3 px-4 text-slate-600">
                                <span>{s.permission === 'download' ? 'View & Download' : 'View Only'}</span>
                                {s.has_passcode === 1 && (
                                  <>
                                    <span aria-hidden="true" className="mx-1.5">·</span>
                                    <span className="inline-flex items-center gap-1 text-slate-800 font-medium">
                                      <Lock className="w-3 h-3" />
                                      Passcode
                                    </span>
                                  </>
                                )}
                              </td>
                              <td className="py-3 px-4 font-medium">
                                <span
                                  className={
                                    statusText === 'Active'
                                      ? 'text-emerald-700'
                                      : statusText === 'Expired' || statusText === 'Limit Reached'
                                        ? 'text-amber-700'
                                        : 'text-slate-500'
                                  }
                                >
                                  {statusText}
                                </span>
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                                {s.max_views !== null ? `${s.access_count} / ${s.max_views}` : s.access_count}
                              </td>
                              <td className="py-3 px-4 text-right">
                                <div className="inline-flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => onOpenPublicShare(s.token)}
                                    className="px-2.5 py-1 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded transition-colors cursor-pointer inline-flex items-center gap-1"
                                  >
                                    <ExternalLink className="w-3 h-3" />
                                    <span>Test Link</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleRevokeShare(s.id)}
                                    className="px-2.5 py-1 text-[11px] font-semibold text-red-700 bg-red-50 hover:bg-red-100 rounded transition-colors cursor-pointer"
                                  >
                                    Revoke
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* 4-Column KPI Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
                  <p className="text-xs font-medium text-slate-500">Total Files</p>
                  <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
                    {loading ? '—' : stats?.totalFiles ?? 0}
                  </p>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
                  <p className="text-xs font-medium text-slate-500">Storage Used</p>
                  <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
                    {loading ? '—' : formatBytes(stats?.usedBytes ?? 0)}
                  </p>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
                  <p className="text-xs font-medium text-slate-500">Active Share Links</p>
                  <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
                    {loading ? '—' : stats?.activeShareCount ?? 0}
                  </p>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
                  <p className="text-xs font-medium text-slate-500">Object Storage</p>
                  <p className="text-sm font-bold text-slate-900 pt-1.5 truncate">
                    {loading
                      ? '—'
                      : stats?.storageMode === 'aws-s3'
                        ? `AWS S3 (${stats.region})`
                        : 'Local S3 Vault'}
                  </p>
                </div>
              </div>

              {/* Visual Storage Breakdown by File Type (Recharts) */}
              {stats && (
                <StorageBreakdownChart
                  categoryUsage={stats.categoryUsage}
                  totalQuotaBytes={stats.quotaBytes}
                  selectedCategory={categoryFilter}
                  onSelectCategory={(cat) => setCategoryFilter(cat)}
                />
              )}

              {/* Drag-and-Drop Upload Zone */}
              <div
                className={`border border-dashed rounded-xl p-5 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                  dragActive
                    ? 'border-blue-600 bg-blue-50/70'
                    : 'border-slate-300 bg-white'
                }`}
              >
                <div className="flex items-center gap-3.5">
                  <div className="w-10 h-10 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                    <CloudUpload className="w-5 h-5" />
                  </div>
                  <div className="space-y-0.5">
                    <p className="text-sm font-semibold text-slate-900">
                      {activeFolder
                        ? `Drag and drop one or multiple files to upload into "${activeFolder.name}"`
                        : 'Drag and drop one or multiple files anywhere on the Dashboard to upload'}
                    </p>
                    <p className="text-xs text-slate-500">
                      Select multiple files at once (up to 50 MB each) · Concurrent uploads to S3 storage
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Select Multiple Files
                </button>
              </div>

              {/* File Listing Section: Search, Category Filters & Sort */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="p-4 border-b border-slate-200 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="relative flex-1 max-w-md">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="file-listing-search"
                        type="text"
                        aria-label="Filter files by name or type"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search files by name or type (e.g. abstract, .py, image, csv)..."
                        className="w-full pl-9 pr-8 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                      />
                      {searchQuery && (
                        <button
                          type="button"
                          onClick={() => setSearchQuery('')}
                          aria-label="Clear search filter"
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                      <span className="text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap">
                        {filteredFiles.length} {filteredFiles.length === 1 ? 'file' : 'files'}
                      </span>
                      <select
                        aria-label="Sort files"
                        value={sortBy}
                        onChange={(e) => setSortBy(e.target.value as SortKey)}
                        className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                      >
                        <option value="newest">Newest First</option>
                        <option value="name">Name A–Z</option>
                        <option value="size">Largest First</option>
                      </select>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto w-full sm:w-fit">
                    {(
                      ['All', 'Documents', 'Images', 'Videos', 'Code & Archives'] as CategoryFilter[]
                    ).map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setCategoryFilter(cat)}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          categoryFilter === cat
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {cat === 'All' ? 'All Files' : cat}
                      </button>
                    ))}
                  </div>
                </div>

                {/* File Table */}
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                        <th className="py-3 px-4">File Name</th>
                        <th className="py-3 px-4">Location & Type</th>
                        <th className="py-3 px-4 text-right">Size</th>
                        <th className="py-3 px-4">Uploaded</th>
                        <th className="py-3 px-4">Access</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {loading ? (
                        Array.from({ length: 4 }).map((_, idx) => (
                          <tr key={idx} className="animate-pulse">
                            <td className="py-3.5 px-4">
                              <div className="h-4 bg-slate-200 rounded w-48" />
                            </td>
                            <td className="py-3.5 px-4">
                              <div className="h-4 bg-slate-100 rounded w-28" />
                            </td>
                            <td className="py-3.5 px-4">
                              <div className="h-4 bg-slate-100 rounded w-14 ml-auto" />
                            </td>
                            <td className="py-3.5 px-4">
                              <div className="h-4 bg-slate-100 rounded w-24" />
                            </td>
                            <td className="py-3.5 px-4">
                              <div className="h-4 bg-slate-100 rounded w-16" />
                            </td>
                            <td className="py-3.5 px-4">
                              <div className="h-4 bg-slate-100 rounded w-24 ml-auto" />
                            </td>
                          </tr>
                        ))
                      ) : filteredFiles.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-12 px-4 text-center space-y-3">
                            <p className="text-sm font-semibold text-slate-900">
                              {searchQuery || categoryFilter !== 'All'
                                ? 'No matching files found'
                                : 'Your cloud drive is empty'}
                            </p>
                            <p className="text-xs text-slate-500">
                              {searchQuery || categoryFilter !== 'All'
                                ? 'Try clearing your search query or switching category tabs.'
                                : 'Upload your first document, image, or archive to store it in the cloud.'}
                            </p>
                            {!searchQuery && categoryFilter === 'All' && (
                              <button
                                type="button"
                                onClick={() => fileInputRef.current?.click()}
                                className="mt-1 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors cursor-pointer"
                              >
                                Upload First File
                              </button>
                            )}
                          </td>
                        </tr>
                      ) : (
                        filteredFiles.map((file) => (
                          <tr key={file.id} className="hover:bg-slate-50/80 transition-colors">
                            <td className="py-3 px-4">
                              <div className="flex items-center gap-2 max-w-[280px]">
                                <button
                                  type="button"
                                  onClick={() => handleToggleStar(file)}
                                  title={file.is_starred === 1 ? 'Unstar file' : 'Star file'}
                                  aria-label={file.is_starred === 1 ? `Unstar ${file.original_name}` : `Star ${file.original_name}`}
                                  className="p-0.5 text-slate-400 hover:text-amber-500 transition-colors cursor-pointer shrink-0"
                                >
                                  <Star
                                    className={`w-3.5 h-3.5 ${
                                      file.is_starred === 1 ? 'fill-amber-400 text-amber-500' : ''
                                    }`}
                                  />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPreviewFile(file)}
                                  className="flex items-center gap-2 text-left font-semibold text-slate-900 hover:text-blue-600 transition-colors cursor-pointer min-w-0"
                                >
                                  {renderFileIcon(file.category)}
                                  <span className="truncate">{file.original_name}</span>
                                </button>
                              </div>
                            </td>

                            <td className="py-3 px-4 text-slate-500 whitespace-nowrap">
                              <span>{file.folder_name || 'Root'}</span>
                              <span aria-hidden="true" className="mx-1.5">·</span>
                              <span>{file.category}</span>
                            </td>

                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                              {formatBytes(file.size_bytes)}
                            </td>

                            <td className="py-3 px-4 text-slate-500 whitespace-nowrap tabular-nums">
                              {formatDate(file.created_at)}
                            </td>

                            <td className="py-3 px-4 whitespace-nowrap font-medium">
                              {file.active_shares > 0 ? (
                                <span className="text-emerald-700">Shared</span>
                              ) : (
                                <span className="text-slate-500">Private</span>
                              )}
                            </td>

                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => setPreviewFile(file)}
                                  title="Preview & Inspect Presigned URL"
                                  aria-label={`Preview ${file.original_name}`}
                                  className="p-1.5 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded-md transition-colors cursor-pointer"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDownload(file)}
                                  title="Download via Presigned URL"
                                  aria-label={`Download ${file.original_name}`}
                                  className="p-1.5 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded-md transition-colors cursor-pointer"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRenameTarget(file);
                                    setRenameValue(file.original_name);
                                  }}
                                  title="Rename File"
                                  aria-label={`Rename ${file.original_name}`}
                                  className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMoveTarget(file);
                                    setMoveFolderChoice(file.folder_id || '');
                                  }}
                                  title="Move to Folder"
                                  aria-label={`Move ${file.original_name}`}
                                  className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                                >
                                  <FolderInput className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setShareModalFile(file)}
                                  title="Share File"
                                  aria-label={`Share ${file.original_name}`}
                                  className="p-1.5 text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 rounded-md transition-colors cursor-pointer"
                                >
                                  <Share2 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleMoveToTrash(file)}
                                  title="Move to Trash"
                                  aria-label={`Move ${file.original_name} to Trash`}
                                  className="p-1.5 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </main>
      </div>

      {/* Modals */}
      {previewFile && (
        <FilePreviewModal
          file={previewFile}
          token={token}
          onClose={() => setPreviewFile(null)}
          onDownload={handleDownload}
        />
      )}

      {shareModalFile && (
        <ShareModal
          file={shareModalFile}
          token={token}
          existingShare={shares.find((s) => s.file_id === shareModalFile.id) || null}
          onClose={() => setShareModalFile(null)}
          onUpdated={fetchDashboardData}
          onOpenPublicShare={(shareToken) => {
            setShareModalFile(null);
            onOpenPublicShare(shareToken);
          }}
        />
      )}

      {moveTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleMoveFile}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-sm p-6 space-y-4"
          >
            <div className="space-y-1">
              <h3 className="text-base font-bold text-slate-900">Move File</h3>
              <p className="text-xs text-slate-500 truncate">{moveTarget.original_name}</p>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="move-folder" className="block text-xs font-semibold text-slate-700">
                Destination Folder
              </label>
              <select
                id="move-folder"
                value={moveFolderChoice}
                onChange={(e) => setMoveFolderChoice(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="">Root (My Cloud Drive)</option>
                {folders.map((folder) => (
                  <option key={folder.id} value={folder.id}>
                    {folder.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setMoveTarget(null)}
                className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer"
              >
                Move File
              </button>
            </div>
          </form>
        </div>
      )}

      {renameTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleRenameFile}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-sm p-6 space-y-4"
          >
            <div className="space-y-1">
              <h3 className="text-base font-bold text-slate-900">Rename File</h3>
              <p className="text-xs text-slate-500 truncate">{renameTarget.original_name}</p>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="rename-input" className="block text-xs font-semibold text-slate-700">
                New File Name
              </label>
              <input
                id="rename-input"
                type="text"
                required
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                autoFocus
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer"
              >
                Save Name
              </button>
            </div>
          </form>
        </div>
      )}

      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-sm p-6 space-y-4">
            <div className="space-y-1">
              <h3 className="text-base font-bold text-slate-900">Permanently Purge Object</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                This will permanently remove{' '}
                <strong className="text-slate-900">{deleteTarget.original_name}</strong> from S3
                object storage and revoke any shared links. This action cannot be undone.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
                className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmPermanentDelete}
                disabled={deleting}
                className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer disabled:opacity-60"
              >
                {deleting ? 'Purging...' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}

      {emptyTrashConfirm && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-sm p-6 space-y-4">
            <div className="space-y-1">
              <h3 className="text-base font-bold text-slate-900">Empty Trash</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Permanently delete all {trashedFiles.length} trashed files from S3 storage and
                reclaim their space?
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEmptyTrashConfirm(false)}
                disabled={deleting}
                className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleEmptyTrash}
                disabled={deleting}
                className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer disabled:opacity-60"
              >
                {deleting ? 'Emptying...' : 'Empty Trash'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
