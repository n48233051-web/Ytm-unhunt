import React, { useState } from 'react';
import { Cpu, Download, RotateCcw, ShieldCheck } from 'lucide-react';
import { AuditEntry, DeviceTelemetry, PermissionState } from '../types/kpk';
import { triggerDownload } from '../utils/fileOps';

interface KopamControlViewProps {
  permissions: PermissionState;
  telemetry: DeviceTelemetry;
  auditLog: AuditEntry[];
  onUpdatePermissions: (patch: Partial<PermissionState>) => void;
  onUpdateTelemetry: (patch: Partial<DeviceTelemetry>) => void;
  onResetWorkspace: () => void;
}

export const KopamControlView: React.FC<KopamControlViewProps> = ({
  permissions,
  telemetry,
  auditLog,
  onUpdatePermissions,
  onUpdateTelemetry,
  onResetWorkspace,
}) => {
  const [dlState, setDlState] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const [dlError, setDlError] = useState<string | null>(null);

  const toggleScope = (key: keyof PermissionState['kopamScopes']) => {
    onUpdatePermissions({
      kopamScopes: {
        ...permissions.kopamScopes,
        [key]: !permissions.kopamScopes[key],
      },
    });
  };

  const handleDownloadHtml = async () => {
    setDlState('loading');
    setDlError(null);
    try {
      const candidates = [
        new URL('kpk.html', window.location.href).toString(),
        '/kpk.html',
      ];
      let htmlText: string | null = null;
      for (const url of candidates) {
        const res = await fetch(url, { cache: 'no-store' });
        if (!res.ok) continue;
        const text = await res.text();
        if (text.includes('<!doctype html') && text.includes('<div id="root"></div>') && text.length > 50000) {
          htmlText = text;
          break;
        }
      }
      if (!htmlText) {
        throw new Error('Standalone HTML file not found on this host (404). Open from the live dev preview.');
      }
      const bytes = new TextEncoder().encode(htmlText);
      triggerDownload('KPK-Kernel-Pain-Killer.html', bytes, 'text/html;charset=utf-8');
      setDlState('done');
      setTimeout(() => setDlState('idle'), 3000);
    } catch (err) {
      setDlState('error');
      setDlError(err instanceof Error ? err.message : 'Download failed');
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-5 py-4 pb-20 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-semibold text-white">KOPAM & Kernel Control</h1>
          <p className="text-xs text-zinc-400">
            KPK uses its own KOPAM permission bridge instead of requiring Root or Shizuku
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleDownloadHtml}
            disabled={dlState === 'loading'}
            className="h-9 px-3 rounded-lg bg-[#FF5A1F] text-white text-xs font-medium hover:bg-[#e54e17] disabled:opacity-60 flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>
              {dlState === 'loading'
                ? 'Preparing...'
                : dlState === 'done'
                  ? 'Downloaded!'
                  : 'Download HTML'}
            </span>
          </button>
          <button
            type="button"
            onClick={onResetWorkspace}
            className="h-9 px-3 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-300 hover:text-white flex items-center gap-1.5 whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset VFS</span>
          </button>
        </div>
      </div>

      {dlError && (
        <div className="px-3 py-2 rounded-lg bg-red-950/50 border border-red-500/30 text-xs font-mono-code text-red-300">
          {dlError}
        </div>
      )}

      {/* Comparison Matrix: MT Manager vs ZArchiver vs KPK */}
      <div className="rounded-xl border border-zinc-800/90 bg-[#0A0C10] overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#101319] border-b border-zinc-800 text-zinc-400">
            <tr>
              <th className="px-4 py-3 font-medium">Manager</th>
              <th className="px-4 py-3 font-medium">Permission Required</th>
              <th className="px-4 py-3 font-medium">Edit Level</th>
              <th className="px-4 py-3 font-medium">/system Safety</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-900 text-zinc-300">
            <tr>
              <td className="px-4 py-3 font-medium">MT Manager</td>
              <td className="px-4 py-3 text-zinc-400">Storage + Root for /etc, /data</td>
              <td className="px-4 py-3 text-zinc-400">Standard + DEX</td>
              <td className="px-4 py-3 text-zinc-400">Cannot edit some locked paths</td>
            </tr>
            <tr>
              <td className="px-4 py-3 font-medium">ZArchiver</td>
              <td className="px-4 py-3 text-zinc-400">Needs Root or Shizuku</td>
              <td className="px-4 py-3 text-zinc-400">Archive + Basic</td>
              <td className="px-4 py-3 text-zinc-400">Requires external binder</td>
            </tr>
            <tr className="bg-[#FF5A1F]/10 text-white">
              <td className="px-4 py-3 font-semibold">KPK (Kernel Pain Killer)</td>
              <td className="px-4 py-3 text-emerald-400 font-medium">KOPAM Only (No Root / Shizuku)</td>
              <td className="px-4 py-3 text-[#FF5A1F] font-medium">Kernel+ Level & Hex</td>
              <td className="px-4 py-3 text-emerald-400">Systemless Overlay (Untouched)</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* KOPAM Permission Scopes */}
        <section className="rounded-xl border border-zinc-800/90 bg-[#0A0C10] p-4 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="w-5 h-5 text-[#FF5A1F]" />
              <div>
                <h2 className="font-display text-base font-semibold text-white">KOPAM Permission Engine</h2>
                <p className="text-xs text-zinc-400">Native Kernel Object & Path Access Manager</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onUpdatePermissions({ kopamGranted: !permissions.kopamGranted })}
              className={`h-9 px-3.5 rounded-lg text-xs font-medium transition-colors ${
                permissions.kopamGranted
                  ? 'bg-emerald-500/20 border border-emerald-500/40 text-emerald-300'
                  : 'bg-[#FF5A1F] text-white'
              }`}
            >
              {permissions.kopamGranted ? 'KOPAM Granted' : 'Grant KOPAM'}
            </button>
          </div>

          <div className="divide-y divide-zinc-900">
            {[
              ['directBlockIO', 'Direct Block & ProcFS I/O', 'Read/write /proc/sys/kernel and sysfs CPU nodes'],
              ['scopedStorageBypass', 'Android Scoped Bypass', 'Unlock /Android/data and /data/local/tmp without Shizuku'],
              ['selinuxBridge', 'SELinux Context Bridge', 'Bridge file context descriptors without disabling enforcement'],
              ['apkDexPatch', 'ELF / KPM / DEX Patching', 'Enable binary magic patching and hex byte modification'],
              ['overlayMount', 'OverlayFS Systemless Mount', 'Shadow /system edits cleanly while physical /system stays R/O'],
            ].map(([key, title, desc]) => {
              const k = key as keyof PermissionState['kopamScopes'];
              const active = permissions.kopamScopes[k];
              return (
                <div key={key} className="py-3 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium text-zinc-100">{title}</p>
                    <p className="text-[11px] text-zinc-500">{desc}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleScope(k)}
                    className={`h-8 px-3 rounded-lg text-xs font-mono-code shrink-0 border ${
                      active
                        ? 'bg-zinc-900 border-emerald-500/40 text-emerald-400'
                        : 'bg-zinc-950 border-zinc-800 text-zinc-500'
                    }`}
                  >
                    {active ? 'ON' : 'OFF'}
                  </button>
                </div>
              );
            })}
          </div>
        </section>

        {/* Hardware & Kernel Profile */}
        <section className="rounded-xl border border-zinc-800/90 bg-[#0A0C10] p-4 space-y-4">
          <div className="flex items-center gap-2.5">
            <Cpu className="w-5 h-5 text-[#FF5A1F]" />
            <div>
              <h2 className="font-display text-base font-semibold text-white">Device & Kernel Profile</h2>
              <p className="text-xs text-zinc-400">Live hardware, 64/32-bit ABI, and privilege flags shown in Top Bar</p>
            </div>
          </div>

          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between py-2 border-b border-zinc-900">
              <span className="text-zinc-400">CPU Architecture</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onUpdateTelemetry({ bitness: '64-bit', arch: 'ARM64-v8a' })}
                  className={`h-8 px-3 rounded-lg font-mono-code ${
                    telemetry.bitness === '64-bit' ? 'bg-[#FF5A1F] text-white' : 'bg-zinc-900 text-zinc-400'
                  }`}
                >
                  64-bit ARM64
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateTelemetry({ bitness: '32-bit', arch: 'ARMv7-a' })}
                  className={`h-8 px-3 rounded-lg font-mono-code ${
                    telemetry.bitness === '32-bit' ? 'bg-[#FF5A1F] text-white' : 'bg-zinc-900 text-zinc-400'
                  }`}
                >
                  32-bit ARMv7
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between py-2 border-b border-zinc-900">
              <span className="text-zinc-400">Kernel Release</span>
              <input
                type="text"
                value={telemetry.kernelVersion}
                onChange={(e) => onUpdateTelemetry({ kernelVersion: e.target.value })}
                className="h-8 px-2.5 w-56 rounded bg-black border border-zinc-800 text-xs font-mono-code text-zinc-100 focus:outline-none focus:border-[#FF5A1F]"
              />
            </div>

            <div className="flex items-center justify-between py-2 border-b border-zinc-900">
              <span className="text-zinc-400">Device Root (su)</span>
              <button
                type="button"
                onClick={() => onUpdatePermissions({ rootDetected: !permissions.rootDetected })}
                className={`h-8 px-3 rounded-lg font-mono-code border ${
                  permissions.rootDetected
                    ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                    : 'bg-zinc-900 border-zinc-800 text-zinc-400'
                }`}
              >
                {permissions.rootDetected ? 'Rooted (su Active)' : 'Not Rooted'}
              </button>
            </div>

            <div className="flex items-center justify-between py-2 border-b border-zinc-900">
              <span className="text-zinc-400">Shizuku Service</span>
              <button
                type="button"
                onClick={() => onUpdatePermissions({ shizukuActive: !permissions.shizukuActive })}
                className={`h-8 px-3 rounded-lg font-mono-code border ${
                  permissions.shizukuActive
                    ? 'bg-zinc-800 border-zinc-600 text-white'
                    : 'bg-zinc-900 border-zinc-800 text-zinc-400'
                }`}
              >
                {permissions.shizukuActive ? 'Active' : 'Disabled (Not Required)'}
              </button>
            </div>

            <div className="flex items-center justify-between py-2">
              <span className="text-zinc-400">SELinux Policy</span>
              <button
                type="button"
                onClick={() =>
                  onUpdateTelemetry({
                    selinuxMode: telemetry.selinuxMode === 'Enforcing' ? 'Permissive' : 'Enforcing',
                  })
                }
                className="h-8 px-3 rounded-lg bg-zinc-900 border border-zinc-800 font-mono-code text-zinc-200"
              >
                {telemetry.selinuxMode}
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* Audit Log */}
      <section className="rounded-xl border border-zinc-800/90 bg-[#0A0C10] overflow-hidden">
        <div className="px-4 py-2.5 bg-[#101319] border-b border-zinc-800/80 flex items-center justify-between">
          <span className="text-xs font-medium text-white">KOPAM Access & Systemless Audit Log</span>
          <span className="text-[11px] font-mono-code text-zinc-500 tabular-nums">{auditLog.length} events</span>
        </div>
        <div className="max-h-52 overflow-y-auto divide-y divide-zinc-900 font-mono-code text-xs">
          {auditLog.length === 0 ? (
            <div className="p-4 text-zinc-500">No events recorded yet.</div>
          ) : (
            auditLog.map((entry) => (
              <div key={entry.id} className="px-4 py-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-zinc-500">{new Date(entry.timestamp).toLocaleTimeString()}</span>
                  <span className="text-[#FF5A1F]">{entry.actor}</span>
                  <span className="text-zinc-200 truncate">{entry.action}</span>
                  <span className="text-zinc-500 truncate">{entry.target}</span>
                </div>
                <span
                  className={
                    entry.outcome === 'BLOCKED'
                      ? 'text-red-400'
                      : entry.outcome === 'SYSTEMLESS'
                        ? 'text-emerald-400'
                        : 'text-zinc-300'
                  }
                >
                  {entry.outcome}
                </span>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
};
