import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Binary,
  Code2,
  FileCode2,
  FileText,
  FolderOpen,
  GitCompare,
  Lock,
  Radio,
  Replace,
  Save,
  ShieldCheck,
  X,
} from 'lucide-react';
import { EditorTab, PermissionState, VfsNode } from '../types/kpk';
import { bytesToBase64, decodeUtf8Safe, formatBytes, getNodeBytes } from '../utils/fileOps';
import { hasLiveHandle, pickRealFilesNative, registerLiveHandle } from '../utils/realDeviceFs';
import { strFromU8, strToU8 } from 'fflate';
import { CodeEditorPane } from './editors/CodeEditorPane';
import { HexEditorPane } from './editors/HexEditorPane';
import { TextEditorPane } from './editors/TextEditorPane';

interface LinuxEditorViewProps {
  nodes: VfsNode[];
  tabs: EditorTab[];
  activeTabId: string;
  permissions: PermissionState;
  onSelectTab: (id: string) => void;
  onCloseTab: (id: string) => void;
  onUpdateTab: (tab: EditorTab) => void;
  onOpenNode: (node: VfsNode, mode?: 'code' | 'text' | 'hex' | 'diff') => void;
  onUpsertAndOpenNode: (node: VfsNode, mode?: 'code' | 'text' | 'hex' | 'diff') => void;
  onSaveFile: (path: string, newContent: string, binaryBase64?: string, perms?: string) => void;
  onSendToExecutor: (node: VfsNode) => void;
  onGrantKopam: () => void;
}

const QUICK_LINUX_FILES = [
  '/etc/hosts',
  '/etc/fstab',
  '/etc/sysctl.conf',
  '/system/build.prop',
  '/proc/sys/kernel/sched_latency_ns',
  '/sys/devices/system/cpu/cpu0/cpufreq/scaling_governor',
  '/data/local/tmp/sched_boost.kpm',
];

export const LinuxEditorView: React.FC<LinuxEditorViewProps> = ({
  nodes,
  tabs,
  activeTabId,
  permissions,
  onSelectTab,
  onCloseTab,
  onUpdateTab,
  onOpenNode,
  onUpsertAndOpenNode,
  onSaveFile,
  onSendToExecutor,
  onGrantKopam,
}) => {
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [useRegex, setUseRegex] = useState(false);
  const [showFindBar, setShowFindBar] = useState(false);
  const [liveSync, setLiveSync] = useState(true);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);
  const fileFallbackRef = useRef<HTMLInputElement>(null);

  const hasEditorAccess = permissions.kopamGranted || permissions.rootDetected || permissions.shizukuActive;
  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0] ?? null;
  const activeNode = useMemo(
    () => (activeTab ? nodes.find((n) => n.path === activeTab.path) ?? null : null),
    [nodes, activeTab]
  );

  const isDeviceLinked = activeTab ? hasLiveHandle(activeTab.path) : false;

  const hexBytes = useMemo(() => {
    if (!activeTab) return new Uint8Array();
    if (activeNode?.binaryBase64 && !activeTab.dirty) {
      return getNodeBytes(activeNode);
    }
    return strToU8(activeTab.content);
  }, [activeTab, activeNode]);

  // Real-time auto-save debounce while typing
  useEffect(() => {
    if (!liveSync || !activeTab || !activeTab.dirty) return;
    const timer = setTimeout(() => {
      onSaveFile(activeTab.path, activeTab.content, undefined, activeNode?.permissions);
      onUpdateTab({ ...activeTab, originalContent: activeTab.content, dirty: false });
      setSavedBanner(
        isDeviceLinked
          ? `Live Synced to Device Disk: ${activeTab.name}`
          : `Live Synced: ${activeTab.path}`
      );
    }, 350);
    return () => clearTimeout(timer);
  }, [liveSync, activeTab, activeNode?.permissions, isDeviceLinked, onSaveFile, onUpdateTab]);

  useEffect(() => {
    if (!savedBanner) return;
    const t = setTimeout(() => setSavedBanner(null), 2400);
    return () => clearTimeout(t);
  }, [savedBanner]);

  const handleSave = () => {
    if (!activeTab) return;
    onSaveFile(activeTab.path, activeTab.content, undefined, activeNode?.permissions);
    onUpdateTab({ ...activeTab, originalContent: activeTab.content, dirty: false });
    const msg = isDeviceLinked
      ? `Synced directly to phone/device file: ${activeTab.name}`
      : activeNode?.protection === 'readonly'
        ? `Saved ${activeTab.path} via KOPAM Systemless Overlay (/system physical ro untouched)`
        : `Saved ${activeTab.path} (${activeTab.content.length} bytes)`;
    setSavedBanner(msg);
  };

  const handleReplaceAll = () => {
    if (!activeTab || !findQuery) return;
    try {
      const rx = useRegex ? new RegExp(findQuery, 'g') : new RegExp(findQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
      const nextContent = activeTab.content.replace(rx, replaceQuery);
      onUpdateTab({ ...activeTab, content: nextContent, dirty: nextContent !== activeTab.originalContent });
    } catch {
      // ignore invalid regex
    }
  };

  const handleHexBytesChange = (nextBytes: Uint8Array) => {
    if (!activeTab) return;
    const nextText = strFromU8(nextBytes, true);
    onSaveFile(activeTab.path, nextText, bytesToBase64(nextBytes), activeNode?.permissions);
    onUpdateTab({ ...activeTab, content: nextText, originalContent: nextText, dirty: false });
    setSavedBanner(
      isDeviceLinked
        ? `HEX Patched & Synced to Device: ${activeTab.name}`
        : `HEX Patched Live: ${activeTab.name}`
    );
  };

  const loadPickedFileIntoEditor = (name: string, bytes: Uint8Array, handle?: unknown) => {
    const targetPath = `/storage/emulated/0/Download/${name}`;
    if (handle) {
      registerLiveHandle(targetPath, handle as Parameters<typeof registerLiveHandle>[1]);
    }
    const isBinary = /\.(kpm|ko|so|dex|bin|zip|apk|png|jpg)$/i.test(name);
    const content = isBinary ? strFromU8(bytes, true) : decodeUtf8Safe(bytes);
    const node: VfsNode = {
      path: targetPath,
      name,
      parentPath: '/storage/emulated/0/Download',
      type: 'file',
      content,
      binaryBase64: isBinary ? bytesToBase64(bytes) : undefined,
      size: bytes.length,
      permissions: '0644',
      owner: 'u0_a241',
      group: 'media_rw',
      selinuxContext: 'u:object_r:fuse:s0',
      protection: 'standard',
      modifiedAt: Date.now(),
    };
    const preferredMode = isBinary ? 'hex' : /\.(sh|json|xml|prop|rc|conf|c|h)$/i.test(name) ? 'code' : 'text';
    onUpsertAndOpenNode(node, preferredMode);
    setSavedBanner(
      handle
        ? `Linked real device file for live editing: ${name}`
        : `Loaded ${name} (${formatBytes(bytes.length)}) into editor`
    );
  };

  const handleOpenPhoneFile = async () => {
    const picked = await pickRealFilesNative();
    if (picked === null) {
      fileFallbackRef.current?.click();
      return;
    }
    if (picked.length > 0) {
      const f = picked[0];
      loadPickedFileIntoEditor(f.name, f.bytes, f.handle);
    }
  };

  const handleFallbackFileInput = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buf = new Uint8Array(await file.arrayBuffer());
    loadPickedFileIntoEditor(file.name, buf);
    e.target.value = '';
  };

  if (!hasEditorAccess) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 pb-24 text-center space-y-5">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-[#11141B] border border-zinc-800 flex items-center justify-center">
          <Lock className="w-7 h-7 text-[#FF5A1F]" />
        </div>
        <div className="space-y-2">
          <h1 className="font-display text-2xl font-semibold text-white">Editor Suite Permission Required</h1>
          <p className="text-sm text-zinc-400 max-w-md mx-auto">
            Opening the HEX Editor, Text Editor, and Code Editor for Linux/Android paths requires KOPAM, Root (su), or Shizuku.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={onGrantKopam}
            className="h-11 px-5 rounded-xl bg-[#FF5A1F] text-white text-sm font-medium hover:bg-[#e54e17] flex items-center gap-2"
          >
            <ShieldCheck className="w-4 h-4" />
            <span>Grant KOPAM Permission (No Root Needed)</span>
          </button>
        </div>
      </div>
    );
  }

  const lines = activeTab ? activeTab.content.split('\n') : [];
  const origLines = activeTab ? activeTab.originalContent.split('\n') : [];

  const modeButtons: { id: EditorTab['mode']; label: string; Icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'hex', label: 'HEX Editor', Icon: Binary },
    { id: 'text', label: 'Text Editor', Icon: FileText },
    { id: 'code', label: 'Code Editor', Icon: Code2 },
    { id: 'diff', label: 'Diff', Icon: GitCompare },
  ];

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-5 py-4 pb-20 space-y-3">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-semibold text-white">Real-Time HEX · Text · Code Editor</h1>
          <p className="text-xs text-zinc-400">
            {isDeviceLinked ? 'Device Disk Linked (Live Write)' : 'KOPAM Live Workspace'} · Instant auto-sync across HEX, Text, and Code
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleOpenPhoneFile}
            className="h-8 px-3 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-200 hover:border-[#FF5A1F] hover:text-white flex items-center gap-1.5 whitespace-nowrap"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>Open Phone File</span>
          </button>
          <input ref={fileFallbackRef} type="file" onChange={handleFallbackFileInput} className="hidden" />

          <button
            type="button"
            onClick={() => setLiveSync((s) => !s)}
            className={`h-8 px-3 rounded-lg border text-xs flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              liveSync
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'bg-zinc-900 border-zinc-800 text-zinc-400'
            }`}
          >
            <Radio className="w-3.5 h-3.5" />
            <span>Live Sync: {liveSync ? 'ON' : 'OFF'}</span>
          </button>

          {activeTab && (
            <>
              <div className="flex items-center p-0.5 rounded-lg bg-[#0D1015] border border-zinc-800 overflow-x-auto">
                {modeButtons.map(({ id, label, Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onUpdateTab({ ...activeTab, mode: id })}
                    className={`h-8 px-2.5 rounded-md text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                      activeTab.mode === id ? 'bg-[#FF5A1F] text-white' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>

              {(activeTab.mode === 'text' || activeTab.mode === 'code') && (
                <button
                  type="button"
                  onClick={() => setShowFindBar((s) => !s)}
                  className="h-8 px-3 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-200 hover:bg-zinc-800 flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Replace className="w-3.5 h-3.5" />
                  <span>Find & Replace</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleSave}
                className="h-8 px-3.5 rounded-lg bg-[#FF5A1F] text-white text-xs font-medium hover:bg-[#e54e17] flex items-center gap-1.5 whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save{activeTab.dirty ? ' *' : ''}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Quick Open System Linux & Binary Files */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        <span className="text-[11px] text-zinc-500 shrink-0 mr-1">Quick Open:</span>
        {QUICK_LINUX_FILES.map((path) => {
          const node = nodes.find((n) => n.path === path);
          if (!node) return null;
          const isBin = /\.(kpm|ko|zip)$/i.test(node.name);
          return (
            <button
              key={path}
              type="button"
              onClick={() => onOpenNode(node, isBin ? 'hex' : 'code')}
              className="h-7 px-2.5 rounded-md bg-[#0D1015] border border-zinc-800 text-[11px] font-mono-code text-zinc-300 hover:border-[#FF5A1F] hover:text-white whitespace-nowrap shrink-0"
            >
              {path}
            </button>
          );
        })}
      </div>

      {/* Open Editor Tabs */}
      {tabs.length > 0 && (
        <div className="flex items-center gap-1 overflow-x-auto border-b border-zinc-800/80 pb-1">
          {tabs.map((tab) => (
            <div
              key={tab.id}
              onClick={() => onSelectTab(tab.id)}
              className={`h-8 px-3 rounded-t-lg flex items-center gap-2 text-xs font-mono-code cursor-pointer shrink-0 border border-b-0 ${
                tab.id === activeTab?.id
                  ? 'bg-[#0E1117] border-zinc-700 text-white'
                  : 'bg-black border-transparent text-zinc-500 hover:text-zinc-300'
              }`}
            >
              <FileCode2 className="w-3.5 h-3.5 text-[#FF5A1F]" />
              <span>{tab.name}{tab.dirty ? ' *' : ''}</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(tab.id);
                }}
                className="text-zinc-500 hover:text-white"
                aria-label={`Close ${tab.name}`}
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {savedBanner && (
        <div className="px-3 py-2 rounded-lg bg-emerald-950/50 border border-emerald-500/30 text-xs font-mono-code text-emerald-300">
          {savedBanner}
        </div>
      )}

      {/* Find & Replace Toolbar */}
      {showFindBar && activeTab && (activeTab.mode === 'text' || activeTab.mode === 'code') && (
        <div className="p-2.5 rounded-xl bg-[#0D1015] border border-zinc-800 flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={findQuery}
            onChange={(e) => setFindQuery(e.target.value)}
            placeholder="Find text or pattern..."
            className="h-8 px-2.5 rounded bg-black border border-zinc-800 text-xs font-mono-code text-white focus:outline-none focus:border-[#FF5A1F]"
          />
          <input
            type="text"
            value={replaceQuery}
            onChange={(e) => setReplaceQuery(e.target.value)}
            placeholder="Replace with..."
            className="h-8 px-2.5 rounded bg-black border border-zinc-800 text-xs font-mono-code text-white focus:outline-none focus:border-[#FF5A1F]"
          />
          <button
            type="button"
            onClick={() => setUseRegex((r) => !r)}
            className={`h-8 px-2.5 rounded text-xs font-mono-code border ${
              useRegex ? 'bg-[#FF5A1F]/20 border-[#FF5A1F] text-[#FF5A1F]' : 'bg-zinc-900 border-zinc-800 text-zinc-400'
            }`}
          >
            .* Regex
          </button>
          <button
            type="button"
            onClick={handleReplaceAll}
            className="h-8 px-3 rounded bg-zinc-800 text-xs text-white hover:bg-zinc-700"
          >
            Replace All
          </button>
        </div>
      )}

      {/* Active Editor System */}
      {!activeTab ? (
        <div className="p-12 rounded-xl border border-zinc-800 bg-[#0A0C10] text-center text-xs text-zinc-500">
          Select any file above or open a file from your phone in HEX, Text, or Code Editor.
        </div>
      ) : activeTab.mode === 'hex' ? (
        <HexEditorPane
          fileName={activeTab.name}
          bytes={hexBytes}
          onChangeBytes={handleHexBytesChange}
        />
      ) : activeTab.mode === 'text' ? (
        <TextEditorPane
          path={activeTab.path}
          content={activeTab.content}
          permissionsLabel={activeNode?.permissions ?? '0644'}
          ownerLabel={activeNode?.owner ?? 'root'}
          onChange={(val) =>
            onUpdateTab({ ...activeTab, content: val, dirty: val !== activeTab.originalContent })
          }
        />
      ) : activeTab.mode === 'code' ? (
        <CodeEditorPane
          path={activeTab.path}
          name={activeTab.name}
          content={activeTab.content}
          onChange={(val) =>
            onUpdateTab({ ...activeTab, content: val, dirty: val !== activeTab.originalContent })
          }
          onExecutePayload={
            activeNode && /\.(sh|kpm|ko|zip)$/i.test(activeNode.name)
              ? () => onSendToExecutor(activeNode)
              : undefined
          }
        />
      ) : (
        <div className="rounded-xl border border-zinc-800/90 bg-[#07090C] overflow-hidden">
          <div className="px-3 py-2 bg-[#0E1117] border-b border-zinc-800/80 flex items-center gap-2 text-[11px] font-mono-code text-zinc-400">
            <GitCompare className="w-3.5 h-3.5 text-[#FF5A1F]" />
            <span>Diff Compare: Saved vs Current Buffer ({activeTab.path})</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-zinc-800 font-mono-code text-xs max-h-[500px] overflow-auto">
            <div className="p-3 space-y-1">
              <p className="text-zinc-500 mb-2">Original</p>
              {origLines.map((l, i) => (
                <div
                  key={i}
                  className={`px-2 py-0.5 rounded ${
                    lines[i] !== l ? 'bg-red-950/40 text-red-300' : 'text-zinc-400'
                  }`}
                >
                  {i + 1}: {l}
                </div>
              ))}
            </div>
            <div className="p-3 space-y-1">
              <p className="text-zinc-500 mb-2">Modified</p>
              {lines.map((l, i) => (
                <div
                  key={i}
                  className={`px-2 py-0.5 rounded ${
                    origLines[i] !== l ? 'bg-emerald-950/40 text-emerald-300' : 'text-zinc-200'
                  }`}
                >
                  {i + 1}: {l}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
