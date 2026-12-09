import React, { useEffect, useState } from 'react';
import { Globe, RefreshCw, Save } from 'lucide-react';
import type { DdnsConfig, DdnsProvider, DdnsStateSnapshot } from '../types/rmm';

interface DdnsTabProps {
  ddnsState: DdnsStateSnapshot | null;
  savedFallbackIp: string;
  onSaveConfig: (cfg: DdnsConfig) => void;
  onSyncIpNow: () => void;
}

export const DdnsTab: React.FC<DdnsTabProps> = ({
  ddnsState,
  savedFallbackIp,
  onSaveConfig,
  onSyncIpNow,
}) => {
  const [enabled, setEnabled] = useState(false);
  const [provider, setProvider] = useState<DdnsProvider>('none');
  const [intervalMinutes, setIntervalMinutes] = useState(5);
  const [cfZoneId, setCfZoneId] = useState('');
  const [cfToken, setCfToken] = useState('');
  const [cfRecord, setCfRecord] = useState('');
  const [duckDomain, setDuckDomain] = useState('');
  const [duckToken, setDuckToken] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    if (!ddnsState) return;
    setEnabled(ddnsState.config.enabled);
    setProvider(ddnsState.config.provider);
    setIntervalMinutes(ddnsState.config.intervalMinutes || 5);
    setCfZoneId(ddnsState.config.cloudflareZoneId ?? '');
    setCfToken(ddnsState.config.cloudflareApiToken ?? '');
    setCfRecord(ddnsState.config.cloudflareRecordName ?? '');
    setDuckDomain(ddnsState.config.duckdnsDomain ?? '');
    setDuckToken(ddnsState.config.duckdnsToken ?? '');
  }, [ddnsState]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveConfig({
      enabled,
      provider,
      intervalMinutes,
      cloudflareZoneId: cfZoneId.trim(),
      cloudflareApiToken: cfToken.trim(),
      cloudflareRecordName: cfRecord.trim(),
      duckdnsDomain: duckDomain.trim(),
      duckdnsToken: duckToken.trim(),
    });
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2500);
  };

  return (
    <div className="h-full overflow-y-auto p-5 sm:p-6">
      <div className="mx-auto max-w-3xl space-y-6">
        {/* Two-Way IP Sync Status */}
        <section className="rounded-lg border border-[#232D3F] bg-[#111827] p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                Two-Way External IP Sync
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                While connected, the agent polls <span className="font-mono text-slate-300">https://api.ipify.org</span> every 5 minutes and pushes{' '}
                <span className="font-mono text-slate-300">{'{"type":"ip_sync"}'}</span> so this browser automatically updates your Address Book Fallback IP.
              </p>
            </div>
            <button
              type="button"
              onClick={onSyncIpNow}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-500 whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Check &amp; Sync External IP
            </button>
          </div>

          <dl className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-[#232D3F] pt-4 text-xs">
            <div>
              <dt className="text-slate-500">Agent Reported Public IP</dt>
              <dd className="mt-1 font-mono text-sm font-medium text-emerald-400 tabular-nums">
                {ddnsState?.externalIp || 'Checking...'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Saved Address Book Fallback IP</dt>
              <dd className="mt-1 font-mono text-sm font-medium text-slate-100 tabular-nums">
                {savedFallbackIp || 'None'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Last Worker Status</dt>
              <dd className="mt-1 text-slate-300">
                {ddnsState?.status || 'Idle'}
              </dd>
            </div>
          </dl>
        </section>

        {/* Built-in DDNS Worker Config */}
        <section className="rounded-lg border border-[#232D3F] bg-[#111827] p-5">
          <div className="flex items-center gap-2 border-b border-[#232D3F] pb-4">
            <Globe className="h-4 w-4 text-blue-400" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-slate-100">
              Built-in Endpoint DDNS Updater
            </h2>
          </div>

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <label className="inline-flex items-center gap-2.5 text-sm text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-600 bg-[#0B0F17] text-blue-600 focus:ring-blue-500"
                />
                Enable automatic 5-minute DDNS updates on this Windows endpoint
              </label>

              <div className="flex items-center gap-2 text-xs text-slate-400">
                <label htmlFor="ddns-interval">Check Interval (min)</label>
                <input
                  id="ddns-interval"
                  type="number"
                  min={1}
                  max={60}
                  value={intervalMinutes}
                  onChange={(e) => setIntervalMinutes(Number(e.target.value) || 5)}
                  className="w-16 rounded-md border border-[#232D3F] bg-[#0B0F17] px-2 py-1 font-mono text-slate-100 tabular-nums focus:border-blue-500 focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label htmlFor="ddns-provider" className="block text-xs font-medium text-slate-300 mb-1.5">
                DDNS Provider
              </label>
              <select
                id="ddns-provider"
                value={provider}
                onChange={(e) => setProvider(e.target.value as DdnsProvider)}
                className="w-full sm:w-72 rounded-md border border-[#232D3F] bg-[#0B0F17] px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
              >
                <option value="none">Disabled (IP Sync Only)</option>
                <option value="cloudflare">Cloudflare DNS API</option>
                <option value="duckdns">DuckDNS</option>
              </select>
            </div>

            {provider === 'cloudflare' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                <div>
                  <label htmlFor="cf-zone" className="block text-xs font-medium text-slate-300 mb-1">
                    Cloudflare Zone ID
                  </label>
                  <input
                    id="cf-zone"
                    type="text"
                    value={cfZoneId}
                    onChange={(e) => setCfZoneId(e.target.value)}
                    placeholder="32-char Zone ID"
                    className="w-full rounded-md border border-[#232D3F] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="cf-record" className="block text-xs font-medium text-slate-300 mb-1">
                    DNS Record Name (A Record)
                  </label>
                  <input
                    id="cf-record"
                    type="text"
                    value={cfRecord}
                    onChange={(e) => setCfRecord(e.target.value)}
                    placeholder="pc01.example.com"
                    className="w-full rounded-md border border-[#232D3F] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="cf-token" className="block text-xs font-medium text-slate-300 mb-1">
                    Cloudflare API Token (Zone:DNS:Edit)
                  </label>
                  <input
                    id="cf-token"
                    type="password"
                    value={cfToken}
                    onChange={(e) => setCfToken(e.target.value)}
                    placeholder="Scoped API Token"
                    className="w-full rounded-md border border-[#232D3F] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
                  />
                </div>
              </div>
            )}

            {provider === 'duckdns' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                <div>
                  <label htmlFor="duck-domain" className="block text-xs font-medium text-slate-300 mb-1">
                    DuckDNS Subdomain
                  </label>
                  <input
                    id="duck-domain"
                    type="text"
                    value={duckDomain}
                    onChange={(e) => setDuckDomain(e.target.value)}
                    placeholder="ws01.lab-direct"
                    className="w-full rounded-md border border-[#232D3F] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="duck-token" className="block text-xs font-medium text-slate-300 mb-1">
                    DuckDNS Token
                  </label>
                  <input
                    id="duck-token"
                    type="password"
                    value={duckToken}
                    onChange={(e) => setDuckToken(e.target.value)}
                    placeholder="DuckDNS account token"
                    className="w-full rounded-md border border-[#232D3F] bg-[#0B0F17] px-3 py-2 font-mono text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
                  />
                </div>
              </div>
            )}

            <div className="flex items-center justify-between pt-3 border-t border-[#232D3F]">
              <span className="text-xs text-emerald-400">
                {savedNotice ? 'DDNS configuration pushed to endpoint config.json.' : ''}
              </span>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-500 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                Save DDNS Settings
              </button>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
};
