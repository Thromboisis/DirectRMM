import React, { useRef, useState } from 'react';
import {
  ArrowUp,
  Download,
  FileText,
  Folder,
  FolderPlus,
  HardDrive,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import type { FileEntry } from '../types/rmm';
import { formatBytes, sanitizeWindowsPath, validateChildEntryName } from '../utils/validation';

interface FilesTabProps {
  drives: string[];
  currentPath: string;
  entries: FileEntry[];
  error: string | null;
  onNavigate: (path: string) => void;
  onCreateFolder: (parent: string, name: string) => void;
  onUploadFile: (parent: string, name: string, contentBase64: string) => void;
  onDownloadFile: (path: string) => void;
  onDeleteEntry: (path: string, parent: string) => void;
}

export const FilesTab: React.FC<FilesTabProps> = ({
  drives,
  currentPath,
  entries,
  error,
  onNavigate,
  onCreateFolder,
  onUploadFile,
  onDownloadFile,
  onDeleteEntry,
}) => {
  const [pathInput, setPathInput] = useState(currentPath);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    setPathInput(currentPath);
  }, [currentPath]);

  const handleGoPath = (e: React.FormEvent) => {
    e.preventDefault();
    const res = sanitizeWindowsPath(pathInput);
    if (!res.ok) {
      setLocalError(res.error);
      return;
    }
    setLocalError(null);
    onNavigate(res.path);
  };

  const handleGoUp = () => {
    const trimmed = currentPath.replace(/\\+$/, '');
    const parts = trimmed.split('\\');
    if (parts.length <= 1) return;
    parts.pop();
    const parent = parts.length === 1 ? `${parts[0]}\\` : parts.join('\\');
    setLocalError(null);
    onNavigate(parent);
  };

  const handleCreateFolderSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateChildEntryName(newFolderName);
    if (!check.ok) {
      setLocalError(check.error);
      return;
    }
    setLocalError(null);
    onCreateFolder(currentPath, check.name);
    setNewFolderName('');
    setCreatingFolder(false);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const check = validateChildEntryName(file.name);
    if (!check.ok) {
      setLocalError(check.error);
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result === 'string') {
        const b64 = result.split(',')[1] ?? '';
        setLocalError(null);
        onUploadFile(currentPath, check.name, b64);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const canGoUp = currentPath.replace(/\\+$/, '').includes('\\');

  return (
    <div className="flex h-full flex-col">
      {/* Toolbar: Drives + Path Bar + Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#232D3F] bg-[#111827] px-4 py-3">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
          {/* Drive buttons */}
          <div
            role="group"
            aria-label="Windows drives"
            className="inline-flex items-center rounded-md border border-[#232D3F] bg-[#0B0F17] p-0.5 text-xs"
          >
            {drives.map((drive) => {
              const active = currentPath.toUpperCase().startsWith(drive.toUpperCase());
              return (
                <button
                  key={drive}
                  type="button"
                  onClick={() => {
                    setLocalError(null);
                    onNavigate(drive);
                  }}
                  className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-mono font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    active ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <HardDrive className="h-3 w-3" aria-hidden="true" />
                  {drive}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={handleGoUp}
            disabled={!canGoUp}
            aria-label="Parent directory"
            title="Up one level"
            className="flex h-8 w-8 items-center justify-center rounded-md border border-[#232D3F] bg-[#0B0F17] text-slate-300 hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>

          <form onSubmit={handleGoPath} className="flex items-center gap-1.5 flex-1 min-w-[200px]">
            <input
              type="text"
              value={pathInput}
              onChange={(e) => setPathInput(e.target.value)}
              aria-label="Current Windows directory path"
              className="w-full rounded-md border border-[#232D3F] bg-[#0B0F17] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
            />
            <button
              type="submit"
              className="rounded-md border border-[#232D3F] bg-[#0B0F17] px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white whitespace-nowrap cursor-pointer"
            >
              Go
            </button>
          </form>
        </div>

        {/* File Operations */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setCreatingFolder((v) => !v);
              setLocalError(null);
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#232D3F] bg-[#0B0F17] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 whitespace-nowrap cursor-pointer"
          >
            <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
            New Folder
          </button>

          <input
            ref={uploadInputRef}
            type="file"
            onChange={handleFileUpload}
            className="hidden"
            aria-label="Upload file to remote directory"
          />
          <button
            type="button"
            onClick={() => uploadInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500 whitespace-nowrap cursor-pointer"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            Upload File
          </button>

          <button
            type="button"
            onClick={() => onNavigate(currentPath)}
            aria-label="Refresh directory"
            className="flex h-8 w-8 items-center justify-center rounded-md border border-[#232D3F] bg-[#0B0F17] text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Inline New Folder Bar */}
      {creatingFolder && (
        <form
          onSubmit={handleCreateFolderSubmit}
          className="flex flex-wrap items-center gap-2 border-b border-[#232D3F] bg-[#131B2A] px-4 py-2.5"
        >
          <label htmlFor="new-folder-input" className="text-xs font-medium text-slate-300">
            Create folder in <span className="font-mono text-slate-200">{currentPath}</span>:
          </label>
          <input
            id="new-folder-input"
            type="text"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            placeholder="Folder name (e.g. Diagnostics)"
            autoFocus
            className="rounded-md border border-[#232D3F] bg-[#0B0F17] px-3 py-1.5 text-xs text-slate-100 focus:border-blue-500 focus:outline-none w-60"
          />
          <button
            type="submit"
            className="rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500 cursor-pointer"
          >
            Create
          </button>
          <button
            type="button"
            onClick={() => {
              setCreatingFolder(false);
              setNewFolderName('');
            }}
            className="rounded-md border border-[#232D3F] px-3 py-1.5 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            Cancel
          </button>
        </form>
      )}

      {(localError || error) && (
        <div
          role="alert"
          className="border-b border-red-900/60 bg-red-950/30 px-4 py-2 text-xs text-red-200"
        >
          {localError || error}
        </div>
      )}

      {/* Directory Listing Table */}
      <div className="flex-1 overflow-auto">
        <table className="w-full border-collapse text-left text-sm">
          <thead className="sticky top-0 z-10 bg-[#111827] border-b border-[#232D3F] text-xs font-medium text-slate-400">
            <tr>
              <th scope="col" className="py-2.5 pl-4 pr-3">Name</th>
              <th scope="col" className="py-2.5 px-3 text-right">Size</th>
              <th scope="col" className="py-2.5 px-3">Modified</th>
              <th scope="col" className="py-2.5 pl-3 pr-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1D2636]">
            {entries.length === 0 ? (
              <tr>
                <td colSpan={4} className="py-12 text-center text-sm text-slate-400">
                  This directory is empty. Upload a file or create a new folder.
                </td>
              </tr>
            ) : (
              entries.map((entry) => (
                <tr key={entry.path} className="h-11 hover:bg-[#131C2B] transition-colors">
                  <td className="py-2 pl-4 pr-3">
                    {entry.isDir ? (
                      <button
                        type="button"
                        onClick={() => {
                          setLocalError(null);
                          onNavigate(entry.path);
                        }}
                        className="inline-flex items-center gap-2 text-[13px] font-medium text-blue-400 hover:text-blue-300 cursor-pointer"
                      >
                        <Folder className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{entry.name}</span>
                      </button>
                    ) : (
                      <div className="inline-flex items-center gap-2 text-[13px] text-slate-200">
                        <FileText className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
                        <span className="font-mono text-xs">{entry.name}</span>
                      </div>
                    )}
                  </td>
                  <td className="py-2 px-3 text-right font-mono text-xs text-slate-400 tabular-nums whitespace-nowrap">
                    {entry.isDir ? '—' : formatBytes(entry.size)}
                  </td>
                  <td className="py-2 px-3 font-mono text-xs text-slate-400 tabular-nums whitespace-nowrap">
                    {entry.modifiedAt ? new Date(entry.modifiedAt).toLocaleString() : '—'}
                  </td>
                  <td className="py-2 pl-3 pr-4 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      {!entry.isDir && (
                        <button
                          type="button"
                          onClick={() => onDownloadFile(entry.path)}
                          aria-label={`Download ${entry.name}`}
                          className="inline-flex items-center gap-1 rounded border border-[#232D3F] bg-[#0B0F17] px-2 py-1 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
                        >
                          <Download className="h-3 w-3" aria-hidden="true" />
                          Download
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onDeleteEntry(entry.path, currentPath)}
                        aria-label={`Delete ${entry.name}`}
                        className="inline-flex items-center gap-1 rounded border border-[#232D3F] bg-[#0B0F17] px-2 py-1 text-xs font-medium text-red-400 hover:bg-red-950/60 cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                        Delete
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
  );
};
