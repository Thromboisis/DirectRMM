import React, { useEffect } from 'react';
import { AlertTriangle, Power, X } from 'lucide-react';

interface RebootModalProps {
  open: boolean;
  hostname: string;
  onCancel: () => void;
  onConfirm: () => void;
}

export const RebootModal: React.FC<RebootModalProps> = ({
  open,
  hostname,
  onCancel,
  onConfirm,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="reboot-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="w-full max-w-md rounded-lg border border-[#232D3F] bg-[#111827] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#232D3F] px-5 py-4">
          <div className="flex items-center gap-2 text-red-400">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            <h2 id="reboot-modal-title" className="text-sm font-semibold text-slate-100">
              Confirm Endpoint Reboot
            </h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel reboot"
            className="flex h-8 w-8 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 text-sm text-slate-300 space-y-2">
          <p>
            Are you sure you want to immediately restart{' '}
            <span className="font-mono font-semibold text-white">{hostname}</span>?
          </p>
          <p className="text-xs text-slate-400">
            Active interactive shells and Remote Desktop sessions will disconnect. The LocalSystem Windows Service will come back online before Windows login.
          </p>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[#232D3F] px-5 py-3.5">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md border border-[#232D3F] bg-[#0B0F17] px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-4 py-2 text-xs font-medium text-white hover:bg-red-500 cursor-pointer"
          >
            <Power className="h-3.5 w-3.5" aria-hidden="true" />
            Reboot Now
          </button>
        </div>
      </div>
    </div>
  );
};
