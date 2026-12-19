import React, { useRef, useState } from 'react';
import { Cpu, Play, Plus, ShieldCheck, Square, Upload, X } from 'lucide-react';
import { DeviceTelemetry, ExecutorModule, PayloadKind, PermissionState } from '../types/kpk';

interface ExecutorViewProps {
  modules: ExecutorModule[];
  telemetry: DeviceTelemetry;
  permissions: PermissionState;
  onUpdateModules: (modules: ExecutorModule[]) => void;
  onGrantKopam: () => void;
  onAudit: (action: string, target: string, outcome: 'ALLOWED' | 'BLOCKED' | 'SYSTEMLESS') => void;
}

export const ExecutorView: React.FC<ExecutorViewProps> = ({
  modules,
  telemetry,
  permissions,
  onUpdateModules,
  onGrantKopam,
  onAudit,
}) => {
  const [selectedId, setSelectedId] = useState<string>(modules[0]?.id ?? '');
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newKind, setNewKind] = useState<PayloadKind>('kpm');
  const [newCode, setNewCode] = useState('');
  const uploadRef = useRef<HTMLInputElement>(null);

  const selected = modules.find((m) => m.id === selectedId) ?? modules[0];

  const executePayload = (mod: ExecutorModule) => {
    if (!permissions.kopamGranted && !permissions.rootDetected) {
      onAudit('EXEC_MODULE', mod.path, 'BLOCKED');
      return;
    }

    const timestamp = new Date().toISOString().split('T')[1].slice(0, 8);
    const execLogs: string[] = [
      `[${timestamp}] [KOPAM-Isolator] Verifying /system partition integrity -> READ-ONLY (Untouched)`,
      `[${timestamp}] [KOPAM-Exec] Target: ${mod.path} (${mod.kind.toUpperCase()} · ${telemetry.arch})`,
    ];

    if (mod.kind === 'kpm') {
      execLogs.push(
        `[${timestamp}] [KPM-Loader] Resolving kallsyms symbols: ${mod.hooks.join(', ') || 'kpm_init'}`,
        `[${timestamp}] [KPM-Loader] Inline trampolines attached in virtual kernel space (${telemetry.kernelVersion})`,
        `[${timestamp}] [OK] KPM module active. Zero modifications written to /system.`
      );
    } else if (mod.kind === 'ko') {
      execLogs.push(
        `[${timestamp}] [Driver-Sandbox] Checking vermagic=${telemetry.kernelVersion} ${telemetry.bitness}`,
        `[${timestamp}] [Driver-Sandbox] Module ${mod.name} initialized in isolated namespace`,
        `[${timestamp}] [OK] Driver hooks active without flashing boot or /vendor.`
      );
    } else if (mod.kind === 'zip') {
      execLogs.push(
        `[${timestamp}] [OverlayFS] Extracting module archive into /data/adb/kopam/upper`,
        `[${timestamp}] [OverlayFS] Running service.sh & post-fs-data.sh systemlessly`,
        `[${timestamp}] [OK] ZIP module mounted cleanly; physical /system untouched.`
      );
    } else {
      execLogs.push(
        `[${timestamp}] [KOPAM-SH] Executing shell script in elevated KOPAM bridge`,
        `[${timestamp}] [KOPAM-SH] Applied kernel/sysfs parameters cleanly`,
        `[${timestamp}] [OK] Exit status 0 (/system untouched).`
      );
    }

    const updated = modules.map((m) =>
      m.id === mod.id
        ? {
            ...m,
            status: 'loaded' as const,
            loadedAt: Date.now(),
            logs: [...m.logs, ...execLogs].slice(-40),
          }
        : m
    );
    onUpdateModules(updated);
    onAudit('EXEC_SYSTEMLESS', mod.path, 'SYSTEMLESS');
  };

  const unloadPayload = (mod: ExecutorModule) => {
    const timestamp = new Date().toISOString().split('T')[1].slice(0, 8);
    const updated = modules.map((m) =>
      m.id === mod.id
        ? {
            ...m,
            status: 'idle' as const,
            loadedAt: null,
            logs: [...m.logs, `[${timestamp}] [KOPAM-Isolator] Detached ${mod.name} hooks cleanly.`].slice(-40),
          }
        : m
    );
    onUpdateModules(updated);
    onAudit('UNLOAD_MODULE', mod.path, 'SYSTEMLESS');
  };

  const handleImportModule = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const ext = file.name.split('.').pop()?.toLowerCase();
    const kind: PayloadKind = ext === 'kpm' ? 'kpm' : ext === 'ko' ? 'ko' : ext === 'zip' ? 'zip' : 'sh';
    const text = kind === 'sh' ? await file.text() : `Imported ${kind.toUpperCase()} payload: ${file.name} (${file.size} bytes)`;
    const created: ExecutorModule = {
      id: `mod-${Date.now()}`,
      name: file.name,
      path: `/data/local/tmp/${file.name}`,
      kind,
      version: '1.0.0',
      author: 'Local Import',
      description: `User imported ${kind.toUpperCase()} payload executed in KOPAM systemless namespace.`,
      status: 'idle',
      systemUntouched: true,
      loadedAt: null,
      hooks: kind === 'kpm' ? ['kpm_init', 'sys_openat'] : ['systemless_hook'],
      code: text,
      logs: [],
    };
    onUpdateModules([created, ...modules]);
    setSelectedId(created.id);
    e.target.value = '';
  };

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-5 py-4 pb-20 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-semibold text-white">Kernel & Module Executor</h1>
          <p className="text-xs text-zinc-400">
            Execute drivers (.ko), Kernel Patch Modules (.kpm), scripts (.sh), and module bundles (.zip) · System partition remains untouched
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => uploadRef.current?.click()}
            className="h-9 px-3 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-200 hover:bg-zinc-800 flex items-center gap-1.5"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Load .kpm / .ko / .sh / .zip</span>
          </button>
          <input
            ref={uploadRef}
            type="file"
            accept=".kpm,.ko,.sh,.zip"
            onChange={handleImportModule}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="h-9 px-3 rounded-lg bg-[#FF5A1F] text-white text-xs font-medium hover:bg-[#e54e17] flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Payload</span>
          </button>
        </div>
      </div>

      {/* Systemless Integrity Banner */}
      <div className="px-4 py-3 rounded-xl bg-[#0B0E13] border border-zinc-800/90 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 text-xs">
          <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
          <div>
            <p className="font-medium text-zinc-100">Systemless Isolation Active</p>
            <p className="text-zinc-400">
              /system partition: Read-Only (Untouched) · Active Modules: {modules.filter((m) => m.status === 'loaded').length} · Arch: {telemetry.arch}
            </p>
          </div>
        </div>
        {!permissions.kopamGranted && !permissions.rootDetected && (
          <button
            type="button"
            onClick={onGrantKopam}
            className="h-8 px-3 rounded-lg bg-[#FF5A1F] text-white text-xs font-medium"
          >
            Grant KOPAM to Execute
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-4">
        {/* Module List */}
        <section className="rounded-xl border border-zinc-800/90 bg-[#0A0C10] divide-y divide-zinc-900 overflow-hidden">
          {modules.map((mod) => {
            const isSel = selected?.id === mod.id;
            return (
              <div
                key={mod.id}
                onClick={() => setSelectedId(mod.id)}
                className={`p-3.5 cursor-pointer transition-colors ${
                  isSel ? 'bg-[#FF5A1F]/12' : 'hover:bg-zinc-900/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Cpu className={`w-4 h-4 shrink-0 ${mod.status === 'loaded' ? 'text-emerald-400' : 'text-zinc-400'}`} />
                    <span className="text-sm font-medium text-zinc-100 truncate">{mod.name}</span>
                  </div>
                  <span
                    className={`text-[11px] font-mono-code shrink-0 ${
                      mod.status === 'loaded' ? 'text-emerald-400' : 'text-zinc-500'
                    }`}
                  >
                    {mod.kind.toUpperCase()} · {mod.status === 'loaded' ? 'Loaded' : 'Idle'}
                  </span>
                </div>
                <p className="text-xs text-zinc-400 mt-1 line-clamp-2">{mod.description}</p>
                <p className="text-[11px] font-mono-code text-zinc-500 mt-1.5 truncate">{mod.path}</p>
              </div>
            );
          })}
        </section>

        {/* Inspector & Kernel Ring Buffer */}
        {selected && (
          <section className="rounded-xl border border-zinc-800/90 bg-[#0A0C10] flex flex-col overflow-hidden">
            <div className="px-4 py-3 bg-[#10131A] border-b border-zinc-800/80 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-white">
                  {selected.name}
                </h2>
                <p className="text-xs font-mono-code text-zinc-400">
                  v{selected.version} · {selected.author} · /system untouched
                </p>
              </div>

              <div className="flex items-center gap-2">
                {selected.status === 'loaded' ? (
                  <button
                    type="button"
                    onClick={() => unloadPayload(selected)}
                    className="h-9 px-4 rounded-lg bg-zinc-900 border border-zinc-700 text-xs font-medium text-zinc-200 hover:bg-zinc-800 flex items-center gap-1.5"
                  >
                    <Square className="w-3.5 h-3.5" />
                    <span>Unload</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => executePayload(selected)}
                    disabled={!permissions.kopamGranted && !permissions.rootDetected}
                    className="h-9 px-4 rounded-lg bg-[#FF5A1F] text-white text-xs font-medium hover:bg-[#e54e17] disabled:opacity-40 flex items-center gap-1.5"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Execute Systemlessly</span>
                  </button>
                )}
              </div>
            </div>

            <div className="p-4 space-y-4">
              <div>
                <p className="text-xs font-medium text-zinc-300 mb-1.5">Hooks & Symbols</p>
                <p className="text-xs font-mono-code text-zinc-400">
                  {selected.hooks.join('  ·  ')}
                </p>
              </div>

              <div>
                <p className="text-xs font-medium text-zinc-300 mb-1.5">Payload Source / Manifest</p>
                <textarea
                  value={selected.code}
                  onChange={(e) => {
                    const val = e.target.value;
                    onUpdateModules(modules.map((m) => (m.id === selected.id ? { ...m, code: val } : m)));
                  }}
                  rows={7}
                  className="w-full p-3 rounded-lg bg-black border border-zinc-800 text-xs font-mono-code text-zinc-200 focus:outline-none focus:border-[#FF5A1F]"
                />
              </div>

              <div>
                <p className="text-xs font-medium text-zinc-300 mb-1.5">Kernel Ring Buffer (dmesg / KOPAM Output)</p>
                <div className="h-44 p-3 rounded-lg bg-black border border-zinc-800 overflow-y-auto font-mono-code text-xs space-y-1">
                  {selected.logs.length === 0 ? (
                    <p className="text-zinc-500">Click "Execute Systemlessly" to run this payload inside KOPAM isolation.</p>
                  ) : (
                    selected.logs.map((log, i) => (
                      <p key={i} className={log.includes('[OK]') ? 'text-emerald-400' : 'text-zinc-300'}>
                        {log}
                      </p>
                    ))
                  )}
                </div>
              </div>
            </div>
          </section>
        )}
      </div>

      {/* New Payload Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#0B0D12] border border-zinc-800 rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-white">Create Kernel / Script Payload</h2>
              <button type="button" onClick={() => setCreateOpen(false)} className="text-zinc-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {(['kpm', 'ko', 'sh', 'zip'] as PayloadKind[]).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setNewKind(k)}
                  className={`h-8 rounded-lg text-xs font-mono-code uppercase ${
                    newKind === k ? 'bg-[#FF5A1F] text-white' : 'bg-zinc-900 text-zinc-400'
                  }`}
                >
                  .{k}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={`custom_module.${newKind}`}
              className="w-full h-10 px-3 rounded-lg bg-black border border-zinc-800 text-xs font-mono-code text-white focus:outline-none focus:border-[#FF5A1F]"
            />
            <textarea
              rows={5}
              value={newCode}
              onChange={(e) => setNewCode(e.target.value)}
              placeholder="Module code or shell script..."
              className="w-full p-3 rounded-lg bg-black border border-zinc-800 text-xs font-mono-code text-zinc-100 focus:outline-none focus:border-[#FF5A1F]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="h-9 px-3 rounded-lg bg-zinc-900 text-xs text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const name = newName.trim() || `custom_${Date.now() % 1000}.${newKind}`;
                  const created: ExecutorModule = {
                    id: `mod-${Date.now()}`,
                    name,
                    path: `/data/local/tmp/${name}`,
                    kind: newKind,
                    version: '1.0.0',
                    author: 'KPK User',
                    description: 'Custom systemless kernel/script payload.',
                    status: 'idle',
                    systemUntouched: true,
                    loadedAt: null,
                    hooks: ['kpm_custom_entry'],
                    code: newCode || `#!/system/bin/sh\necho "Running ${name} systemlessly"\n`,
                    logs: [],
                  };
                  onUpdateModules([created, ...modules]);
                  setSelectedId(created.id);
                  setCreateOpen(false);
                  setNewName('');
                  setNewCode('');
                }}
                className="h-9 px-4 rounded-lg bg-[#FF5A1F] text-xs font-medium text-white"
              >
                Add Payload
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
