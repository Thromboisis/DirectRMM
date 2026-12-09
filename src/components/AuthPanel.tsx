import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  Lock,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import type { EndpointRecord, HandshakeStage } from '../types/rmm';
import { SIMULATED_AGENT_KEY, SIMULATED_PASSWORD } from '../utils/storage';

interface AuthPanelProps {
  endpoint: EndpointRecord;
  stage: HandshakeStage;
  stageDetail: string;
  errorMessage: string | null;
  retryAfterSecs: number;
  onConnect: (agentKey: string, password: string) => void;
  onEditEndpoint: () => void;
}

export const AuthPanel: React.FC<AuthPanelProps> = ({
  endpoint,
  stage,
  stageDetail,
  errorMessage,
  retryAfterSecs,
  onConnect,
  onEditEndpoint,
}) => {
  const [agentKey, setAgentKey] = useState(endpoint.agentKey);
  const [password, setPassword] = useState(endpoint.password);
  const [showKey, setShowKey] = useState(false);
  const [showPwd, setShowPwd] = useState(false);
  const [countdown, setCountdown] = useState(retryAfterSecs);

  useEffect(() => {
    setAgentKey(endpoint.agentKey);
    setPassword(endpoint.password);
  }, [endpoint.id, endpoint.agentKey, endpoint.password]);

  useEffect(() => {
    setCountdown(retryAfterSecs);
    if (retryAfterSecs <= 0) return;
    const timer = setInterval(() => {
      setCountdown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [retryAfterSecs]);

  const isBusy =
    stage === 'connecting_primary' ||
    stage === 'connecting_fallback' ||
    stage === 'silent_key_gate' ||
    stage === 'challenge_hmac';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!agentKey.trim() || !password) return;
    onConnect(agentKey.trim(), password);
  };

  return (
    <div className="mx-auto max-w-2xl px-4 py-8 sm:py-12">
      <div className="rounded-lg border border-[#232D3F] bg-[#111827] p-6 sm:p-8">
        <div className="flex items-start justify-between gap-4 border-b border-[#232D3F] pb-5">
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold text-slate-100">
              Direct TLS Handshake
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              Authenticate directly with <span className="font-medium text-slate-200">{endpoint.nickname}</span> over
              port <span className="font-mono tabular-nums text-slate-200">{endpoint.port}</span>.
            </p>
          </div>
          <button
            type="button"
            onClick={onEditEndpoint}
            className="rounded-md border border-[#232D3F] bg-[#0B0F17] px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Edit Endpoint
          </button>
        </div>

        {/* Endpoint Target & TLS Fingerprint Summary */}
        <dl className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div>
            <dt className="text-slate-500">Primary Hostname / DDNS</dt>
            <dd className="mt-1 font-mono text-slate-200 break-all">
              {endpoint.hostname || 'Not configured'}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">Last-Known Fallback IP</dt>
            <dd className="mt-1 font-mono text-slate-200 tabular-nums">
              {endpoint.fallbackIp || 'None saved yet'}
            </dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="flex items-center gap-1.5 text-slate-500">
              <Fingerprint className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              Pinned TLS SHA-256 Certificate Fingerprint
            </dt>
            <dd className="mt-1 font-mono text-[11px] leading-relaxed text-slate-300 break-all bg-[#0B0F17] border border-[#232D3F] rounded-md px-3 py-2">
              {endpoint.fingerprint || 'Not recorded (run agent.exe info on Windows host)'}
            </dd>
          </div>
        </dl>

        {/* Simulated Endpoint Helper Note */}
        {endpoint.mode === 'simulated' && (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 rounded-md border border-blue-900/50 bg-blue-950/25 px-3.5 py-2.5 text-xs text-slate-300">
            <div className="flex items-center gap-2 min-w-0">
              <Terminal className="h-4 w-4 text-blue-400 shrink-0" aria-hidden="true" />
              <span>
                Simulated local Windows 11 host ready. Test wrong key for silent TCP drop, or wrong password for exponential backoff.
              </span>
            </div>
            {(agentKey !== SIMULATED_AGENT_KEY || password !== SIMULATED_PASSWORD) && (
              <button
                type="button"
                onClick={() => {
                  setAgentKey(SIMULATED_AGENT_KEY);
                  setPassword(SIMULATED_PASSWORD);
                }}
                className="text-blue-400 hover:text-blue-300 font-medium whitespace-nowrap cursor-pointer"
              >
                Restore Demo Credentials
              </button>
            )}
          </div>
        )}

        {/* Silent Key + HMAC Password Form */}
        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="auth-agent-key" className="block text-xs font-medium text-slate-300 mb-1.5">
              32-Character Agent Key (Silent Key Gate)
            </label>
            <div className="relative">
              <KeyRound
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500"
                aria-hidden="true"
              />
              <input
                id="auth-agent-key"
                type={showKey ? 'text' : 'password'}
                value={agentKey}
                onChange={(e) => setAgentKey(e.target.value)}
                required
                placeholder="32-character hex key from agent.exe info"
                className="w-full rounded-md border border-[#232D3F] bg-[#0B0F17] pl-9 pr-10 py-2.5 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                aria-label={showKey ? 'Hide agent key' : 'Show agent key'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="auth-password" className="block text-xs font-medium text-slate-300 mb-1.5">
              Endpoint Administrator Password (HMAC-SHA256 Nonce Response)
            </label>
            <div className="relative">
              <Lock
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500"
                aria-hidden="true"
              />
              <input
                id="auth-password"
                type={showPwd ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                placeholder="Password configured via agent.exe set-password"
                className="w-full rounded-md border border-[#232D3F] bg-[#0B0F17] pl-9 pr-10 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPwd((v) => !v)}
                aria-label={showPwd ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                {showPwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {/* Live Handshake Stage or Error Banner */}
          {isBusy && (
            <div
              role="status"
              className="flex items-center gap-2.5 rounded-md border border-blue-900/60 bg-blue-950/30 px-3.5 py-2.5 text-xs text-blue-200"
            >
              <ShieldCheck className="h-4 w-4 text-blue-400 shrink-0" aria-hidden="true" />
              <span>{stageDetail}</span>
            </div>
          )}

          {errorMessage && !isBusy && (
            <div
              role="alert"
              className={`flex items-start gap-2.5 rounded-md border px-3.5 py-3 text-xs ${
                stage === 'silent_dropped'
                  ? 'border-amber-900/70 bg-amber-950/30 text-amber-200'
                  : 'border-red-900/70 bg-red-950/30 text-red-200'
              }`}
            >
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="font-medium">
                  {stage === 'silent_dropped'
                    ? 'Silent TCP Connection Drop (Stealth Gate)'
                    : 'Challenge-Response Authentication Failed'}
                </p>
                <p className="mt-0.5 opacity-90">{errorMessage}</p>
                {countdown > 0 && (
                  <p className="mt-1 font-mono tabular-nums text-amber-300">
                    Backoff lockout remaining: {countdown}s
                  </p>
                )}
              </div>
            </div>
          )}

          <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-slate-500">
              Password never leaves browser · 32-byte nonce HMAC-SHA256
            </span>
            <button
              type="submit"
              disabled={isBusy || countdown > 0}
              className="inline-flex items-center justify-center gap-2 rounded-md bg-blue-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap cursor-pointer"
            >
              {isBusy
                ? 'Authenticating...'
                : countdown > 0
                  ? `Locked (${countdown}s)`
                  : 'Connect (Direct TLS)'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
