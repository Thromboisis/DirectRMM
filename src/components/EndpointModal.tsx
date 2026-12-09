import React, { useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import type { EndpointMode, EndpointRecord } from '../types/rmm';
import { generateAgentKey } from '../utils/crypto';
import { validatePort } from '../utils/validation';

interface EndpointModalProps {
  open: boolean;
  editingEndpoint: EndpointRecord | null;
  onClose: () => void;
  onSave: (record: EndpointRecord) => void;
}

export const EndpointModal: React.FC<EndpointModalProps> = ({
  open,
  editingEndpoint,
  onClose,
  onSave,
}) => {
  const [nickname, setNickname] = useState('');
  const [mode, setMode] = useState<EndpointMode>('direct');
  const [hostname, setHostname] = useState('');
  const [fallbackIp, setFallbackIp] = useState('');
  const [port, setPort] = useState('9443');
  const [agentKey, setAgentKey] = useState('');
  const [fingerprint, setFingerprint] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (editingEndpoint) {
      setNickname(editingEndpoint.nickname);
      setMode(editingEndpoint.mode);
      setHostname(editingEndpoint.hostname);
      setFallbackIp(editingEndpoint.fallbackIp);
      setPort(String(editingEndpoint.port));
      setAgentKey(editingEndpoint.agentKey);
      setFingerprint(editingEndpoint.fingerprint);
      setPassword(editingEndpoint.password);
    } else {
      setNickname('');
      setMode('direct');
      setHostname('');
      setFallbackIp('');
      setPort('9443');
      setAgentKey('');
      setFingerprint('');
      setPassword('');
    }
  }, [open, editingEndpoint]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedPort = Number(port);
    if (!nickname.trim()) {
      setError('Endpoint nickname is required.');
      return;
    }
    if (!hostname.trim() && !fallbackIp.trim()) {
      setError('Provide at least a Hostname/DDNS or a Last-Known Fallback IP.');
      return;
    }
    if (!validatePort(parsedPort)) {
      setError('Port must be a whole number between 1 and 65535.');
      return;
    }

    onSave({
      id: editingEndpoint?.id ?? `ep-${Date.now()}`,
      nickname: nickname.trim(),
      mode,
      hostname: hostname.trim(),
      fallbackIp: fallbackIp.trim(),
      port: parsedPort,
      agentKey: agentKey.trim(),
      fingerprint: fingerprint.trim(),
      password,
      lastSyncedAt: editingEndpoint?.lastSyncedAt,
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="endpoint-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-lg border border-[#232D3F] bg-[#111827] shadow-2xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-[#232D3F] px-5 py-4">
          <h2 id="endpoint-modal-title" className="text-base font-semibold text-slate-100">
            {editingEndpoint ? 'Edit Address Book Endpoint' : 'Add Windows Endpoint'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="flex h-8 w-8 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label htmlFor="ep-nickname" className="block text-xs font-medium text-slate-300 mb-1">
                Endpoint Nickname
              </label>
              <input
                id="ep-nickname"
                type="text"
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                placeholder="e.g. OFFICE-PC-02"
                required
                className="w-full rounded-md border border-[#232D3F] bg-[#0B0F17] px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="ep-mode" className="block text-xs font-medium text-slate-300 mb-1">
                Connection Mode
              </label>
              <select
                id="ep-mode"
                value={mode}
                onChange={(e) => setMode(e.target.value as EndpointMode)}
                className="w-full rounded-md border border-[#232D3F] bg-[#0B0F17] px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
              >
                <option value="direct">Direct TLS WebSocket (wss://)</option>
                <option value="simulated">Simulated Local Endpoint</option>
              </select>
            </div>

            <div>
              <label htmlFor="ep-port" className="block text-xs font-medium text-slate-300 mb-1">
                Custom Port
              </label>
              <input
                id="ep-port"
                type="number"
                min={1}
                max={65535}
                value={port}
                onChange={(e) => setPort(e.target.value)}
                required
                className="w-full rounded-md border border-[#232D3F] bg-[#0B0F17] px-3 py-2 font-mono text-sm text-slate-100 tabular-nums focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="ep-host" className="block text-xs font-medium text-slate-300 mb-1">
                Hostname / DDNS
              </label>
              <input
                id="ep-host"
                type="text"
                value={hostname}
                onChange={(e) => setHostname(e.target.value)}
                placeholder="pc1.mydomain.duckdns.org"
                className="w-full rounded-md border border-[#232D3F] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="ep-fallback" className="block text-xs font-medium text-slate-300 mb-1">
                Last-Known Fallback IP
              </label>
              <input
                id="ep-fallback"
                type="text"
                value={fallbackIp}
                onChange={(e) => setFallbackIp(e.target.value)}
                placeholder="203.0.113.15"
                className="w-full rounded-md border border-[#232D3F] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-slate-100 tabular-nums focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="ep-key" className="block text-xs font-medium text-slate-300">
                  32-Character Agent Key
                </label>
                <button
                  type="button"
                  onClick={() => setAgentKey(generateAgentKey())}
                  className="inline-flex items-center gap-1 text-[11px] text-blue-400 hover:text-blue-300 cursor-pointer"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  Generate Sample Key
                </button>
              </div>
              <input
                id="ep-key"
                type="text"
                value={agentKey}
                onChange={(e) => setAgentKey(e.target.value)}
                placeholder="Output from agent.exe info"
                className="w-full rounded-md border border-[#232D3F] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="ep-fp" className="block text-xs font-medium text-slate-300 mb-1">
                TLS SHA-256 Certificate Fingerprint
              </label>
              <input
                id="ep-fp"
                type="text"
                value={fingerprint}
                onChange={(e) => setFingerprint(e.target.value)}
                placeholder="AA:BB:CC:..."
                className="w-full rounded-md border border-[#232D3F] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="ep-password" className="block text-xs font-medium text-slate-300 mb-1">
                Saved Password (Optional — stored locally in browser)
              </label>
              <input
                id="ep-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Leave blank to enter on each connection"
                className="w-full rounded-md border border-[#232D3F] bg-[#0B0F17] px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </div>
          </div>

          {error && (
            <div role="alert" className="rounded-md border border-red-900/70 bg-red-950/30 px-3 py-2 text-xs text-red-200">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#232D3F]">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-[#232D3F] bg-[#0B0F17] px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-500 cursor-pointer"
            >
              {editingEndpoint ? 'Save Changes' : 'Save Endpoint'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
