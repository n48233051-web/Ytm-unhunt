import { useEffect, useState } from 'react';
import { strToU8 } from 'fflate';
import { BottomNav } from './components/BottomNav';
import { CommandsRunnerView } from './components/CommandsRunnerView';
import { ExecutorView } from './components/ExecutorView';
import { FileManagerView } from './components/FileManagerView';
import { KopamControlView } from './components/KopamControlView';
import { LinuxEditorView } from './components/LinuxEditorView';
import { TopBar } from './components/TopBar';
import { INITIAL_EXECUTOR_MODULES, INITIAL_VFS_NODES } from './data/initialFs';
import { writeLiveHandle } from './utils/realDeviceFs';
import {
  AuditEntry,
  DeviceTelemetry,
  EditorTab,
  ExecutorModule,
  PermissionState,
  TabId,
  VfsNode,
} from './types/kpk';

const STORAGE_VFS_KEY = 'kpk_vfs_v1';
const STORAGE_PERMS_KEY = 'kpk_perms_v1';
const STORAGE_MODS_KEY = 'kpk_modules_v1';

function detectInitialBitness(): '64-bit' | '32-bit' {
  if (typeof navigator === 'undefined') return '64-bit';
  const ua = `${navigator.userAgent} ${navigator.platform}`.toLowerCase();
  if (ua.includes('armv7') || ua.includes('x86 ') || ua.includes('i686') || ua.includes('32')) {
    if (!ua.includes('x86_64') && !ua.includes('win64') && !ua.includes('arm64') && !ua.includes('aarch64')) {
      return '32-bit';
    }
  }
  return '64-bit';
}

const DEFAULT_PERMISSIONS: PermissionState = {
  kopamGranted: true,
  kopamScopes: {
    directBlockIO: true,
    scopedStorageBypass: true,
    selinuxBridge: true,
    apkDexPatch: true,
    overlayMount: true,
  },
  rootDetected: false,
  shizukuActive: false,
};

export function App() {
  const [activeTab, setActiveTab] = useState<TabId>('files');

  const [nodes, setNodes] = useState<VfsNode[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_VFS_KEY);
      if (raw) return JSON.parse(raw) as VfsNode[];
    } catch {
      // ignore corrupted storage
    }
    return INITIAL_VFS_NODES;
  });

  const [permissions, setPermissions] = useState<PermissionState>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_PERMS_KEY);
      if (raw) return JSON.parse(raw) as PermissionState;
    } catch {
      // ignore
    }
    return DEFAULT_PERMISSIONS;
  });

  const [modules, setModules] = useState<ExecutorModule[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_MODS_KEY);
      if (raw) return JSON.parse(raw) as ExecutorModule[];
    } catch {
      // ignore
    }
    return INITIAL_EXECUTOR_MODULES;
  });

  const initialBits = detectInitialBitness();
  const [telemetry, setTelemetry] = useState<DeviceTelemetry>({
    deviceModel: 'Android GKI Device',
    bitness: initialBits,
    arch: initialBits === '64-bit' ? 'ARM64-v8a' : 'ARMv7-a',
    kernelVersion: '6.1.75-android14-11-g8a4f2c9',
    androidVersion: 'Android 15 (API 35)',
    selinuxMode: 'Enforcing',
    pageSize: '4KB',
  });

  const [envProps, setEnvProps] = useState<Record<string, string>>({
    'ro.build.version.release': '15',
    'ro.build.version.sdk': '35',
    'ro.product.cpu.abi': initialBits === '64-bit' ? 'arm64-v8a' : 'armeabi-v7a',
    'ro.product.cpu.abilist': 'arm64-v8a,armeabi-v7a,armeabi',
    'ro.product.model': 'KPK Kernel Device',
    'ro.boot.verifiedbootstate': 'green',
    'persist.sys.kopam.bridge': 'enabled',
    'debug.sf.hw': '1',
  });

  const [sysctlMap, setSysctlMap] = useState<Record<string, string>>({
    'kernel.sched_latency_ns': '6000000',
    'kernel.perf_event_paranoid': '2',
    'vm.swappiness': '60',
    'vm.vfs_cache_pressure': '80',
    'net.ipv4.tcp_congestion_control': 'bbr',
  });

  const [editorTabs, setEditorTabs] = useState<EditorTab[]>(() => {
    const starter = INITIAL_VFS_NODES.find((n) => n.path === '/etc/hosts');
    if (!starter) return [];
    return [
      {
        id: 'tab-hosts',
        path: starter.path,
        name: starter.name,
        content: starter.content,
        originalContent: starter.content,
        mode: 'code',
        dirty: false,
      },
    ];
  });
  const [activeEditorTabId, setActiveEditorTabId] = useState<string>('tab-hosts');

  const [auditLog, setAuditLog] = useState<AuditEntry[]>([
    {
      id: 'init-1',
      timestamp: Date.now(),
      actor: 'KOPAM',
      action: 'BRIDGE_INIT',
      target: '/data/adb/kopam/upper',
      outcome: 'SYSTEMLESS',
    },
  ]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_VFS_KEY, JSON.stringify(nodes));
    } catch {
      // ignore quota error
    }
  }, [nodes]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_PERMS_KEY, JSON.stringify(permissions));
    } catch {
      // ignore
    }
  }, [permissions]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_MODS_KEY, JSON.stringify(modules));
    } catch {
      // ignore
    }
  }, [modules]);

  const appendAudit = (action: string, target: string, outcome: 'ALLOWED' | 'BLOCKED' | 'SYSTEMLESS') => {
    const actor = permissions.kopamGranted ? 'KOPAM' : permissions.rootDetected ? 'ROOT' : 'KERNEL';
    setAuditLog((prev) => [
      {
        id: `aud-${Date.now()}-${Math.random()}`,
        timestamp: Date.now(),
        actor,
        action,
        target,
        outcome,
      },
      ...prev.slice(0, 79),
    ]);
  };

  const handleGrantKopam = () => {
    setPermissions((prev) => ({
      ...prev,
      kopamGranted: true,
      kopamScopes: {
        directBlockIO: true,
        scopedStorageBypass: true,
        selinuxBridge: true,
        apkDexPatch: true,
        overlayMount: true,
      },
    }));
    appendAudit('GRANT_KOPAM', 'ALL_SCOPES', 'ALLOWED');
  };

  const handleOpenInEditor = (node: VfsNode, mode: 'code' | 'text' | 'hex' | 'diff' = 'code') => {
    const existing = editorTabs.find((t) => t.path === node.path);
    if (existing) {
      setEditorTabs((prev) => prev.map((t) => (t.id === existing.id ? { ...t, mode } : t)));
      setActiveEditorTabId(existing.id);
    } else {
      const id = `tab-${Date.now()}`;
      const newTab: EditorTab = {
        id,
        path: node.path,
        name: node.name,
        content: node.content,
        originalContent: node.content,
        mode,
        dirty: false,
      };
      setEditorTabs((prev) => [...prev, newTab]);
      setActiveEditorTabId(id);
    }
    setActiveTab('editor');
  };

  const handleSaveEditorFile = (path: string, newContent: string, binaryBase64?: string, perms?: string) => {
    setNodes((prev) =>
      prev.map((n) =>
        n.path === path
          ? {
              ...n,
              content: newContent,
              binaryBase64: binaryBase64 ?? n.binaryBase64,
              size: binaryBase64 ? Math.floor((binaryBase64.length * 3) / 4) : newContent.length,
              permissions: perms ?? n.permissions,
              modifiedAt: Date.now(),
            }
          : n
      )
    );
    let outBytes: Uint8Array;
    if (binaryBase64) {
      const bin = atob(binaryBase64);
      outBytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) outBytes[i] = bin.charCodeAt(i);
    } else {
      outBytes = strToU8(newContent);
    }
    void writeLiveHandle(path, outBytes);
    const targetNode = nodes.find((n) => n.path === path);
    appendAudit('LIVE_SAVE', path, targetNode?.protection === 'readonly' ? 'SYSTEMLESS' : 'ALLOWED');
  };

  const handleUpsertAndOpenNode = (node: VfsNode, mode: 'code' | 'text' | 'hex' | 'diff' = 'code') => {
    setNodes((prev) => [...prev.filter((n) => n.path !== node.path), node]);
    handleOpenInEditor(node, mode);
  };

  const handleSendToExecutor = (node: VfsNode) => {
    const ext = node.name.split('.').pop()?.toLowerCase();
    const kind = ext === 'kpm' ? 'kpm' : ext === 'ko' ? 'ko' : ext === 'zip' ? 'zip' : 'sh';
    const existing = modules.find((m) => m.path === node.path);
    if (!existing) {
      const mod: ExecutorModule = {
        id: `mod-${Date.now()}`,
        name: node.name,
        path: node.path,
        kind,
        version: '1.0.0',
        author: 'Workspace',
        description: `Dispatched from KPK File Manager (${node.path})`,
        status: 'idle',
        systemUntouched: true,
        loadedAt: null,
        hooks: kind === 'kpm' ? ['kpm_init'] : ['systemless_overlay'],
        code: node.content,
        logs: [],
      };
      setModules((prev) => [mod, ...prev]);
    }
    setActiveTab('executor');
  };

  const handleTriggerModuleFromShell = (path: string) => {
    const found = modules.find((m) => m.path === path);
    if (found) {
      setModules((prev) =>
        prev.map((m) =>
          m.id === found.id
            ? {
                ...m,
                status: 'loaded',
                loadedAt: Date.now(),
                logs: [
                  ...m.logs,
                  `[SHELL] Executed ${path} in KOPAM systemless namespace (/system untouched).`,
                ],
              }
            : m
        )
      );
    }
  };

  const handleResetWorkspace = () => {
    setNodes(INITIAL_VFS_NODES);
    setModules(INITIAL_EXECUTOR_MODULES);
    setPermissions(DEFAULT_PERMISSIONS);
    appendAudit('RESET_VFS', 'WORKSPACE', 'ALLOWED');
  };

  return (
    <div className="min-h-screen bg-black text-zinc-100 flex flex-col">
      <TopBar
        telemetry={telemetry}
        permissions={permissions}
        onOpenKopam={() => setActiveTab('kopam')}
      />

      <main className="flex-1">
        {activeTab === 'files' && (
          <FileManagerView
            nodes={nodes}
            permissions={permissions}
            onUpdateNodes={setNodes}
            onOpenInEditor={handleOpenInEditor}
            onSendToExecutor={handleSendToExecutor}
            onGrantKopam={handleGrantKopam}
            onAudit={appendAudit}
          />
        )}

        {activeTab === 'commands' && (
          <CommandsRunnerView
            nodes={nodes}
            permissions={permissions}
            telemetry={telemetry}
            modules={modules}
            envProps={envProps}
            sysctlMap={sysctlMap}
            onUpdateNodes={setNodes}
            onUpdatePermissions={(patch) => setPermissions((p) => ({ ...p, ...patch }))}
            onUpdateTelemetry={(patch) => setTelemetry((t) => ({ ...t, ...patch }))}
            onUpdateProps={setEnvProps}
            onUpdateSysctl={setSysctlMap}
            onTriggerModule={handleTriggerModuleFromShell}
            onAudit={appendAudit}
          />
        )}

        {activeTab === 'executor' && (
          <ExecutorView
            modules={modules}
            telemetry={telemetry}
            permissions={permissions}
            onUpdateModules={setModules}
            onGrantKopam={handleGrantKopam}
            onAudit={appendAudit}
          />
        )}

        {activeTab === 'editor' && (
          <LinuxEditorView
            nodes={nodes}
            tabs={editorTabs}
            activeTabId={activeEditorTabId}
            permissions={permissions}
            onSelectTab={setActiveEditorTabId}
            onCloseTab={(id) => {
              setEditorTabs((prev) => {
                const filtered = prev.filter((t) => t.id !== id);
                if (activeEditorTabId === id && filtered.length > 0) {
                  setActiveEditorTabId(filtered[0].id);
                }
                return filtered;
              });
            }}
            onUpdateTab={(updated) =>
              setEditorTabs((prev) => prev.map((t) => (t.id === updated.id ? updated : t)))
            }
            onOpenNode={handleOpenInEditor}
            onUpsertAndOpenNode={handleUpsertAndOpenNode}
            onSaveFile={handleSaveEditorFile}
            onSendToExecutor={handleSendToExecutor}
            onGrantKopam={handleGrantKopam}
          />
        )}

        {activeTab === 'kopam' && (
          <KopamControlView
            permissions={permissions}
            telemetry={telemetry}
            auditLog={auditLog}
            onUpdatePermissions={(patch) => setPermissions((p) => ({ ...p, ...patch }))}
            onUpdateTelemetry={(patch) => setTelemetry((t) => ({ ...t, ...patch }))}
            onResetWorkspace={handleResetWorkspace}
          />
        )}
      </main>

      <BottomNav activeTab={activeTab} onSelectTab={setActiveTab} />
    </div>
  );
}

export default App;
