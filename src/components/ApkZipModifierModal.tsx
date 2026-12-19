import React, { useMemo, useRef, useState } from 'react';
import {
  Archive,
  Download,
  FilePlus2,
  FolderOpen,
  PackageCheck,
  Save,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { strFromU8, strToU8 } from 'fflate';
import { VfsNode } from '../types/kpk';
import {
  bytesToBase64,
  computeCrc32,
  formatBytes,
  getNodeBytes,
  packZipFile,
  triggerDownload,
  unpackZipFile,
} from '../utils/fileOps';
import { HexEditorPane } from './editors/HexEditorPane';

interface ApkZipModifierModalProps {
  initialNode: VfsNode | null;
  onSaveArchiveToVfs: (
    targetPath: string,
    name: string,
    bytes: Uint8Array,
    entryCount: number
  ) => Promise<void>;
  onClose: () => void;
}

function isLikelyTextEntry(name: string, bytes: Uint8Array): boolean {
  if (/\.(txt|json|xml|sh|prop|ini|conf|yaml|yml|md|csv|rc|MF|SF|RSA|html|js|ts|css|smali)$/i.test(name)) {
    return true;
  }
  const sample = bytes.slice(0, Math.min(bytes.length, 128));
  let nonPrintable = 0;
  for (let i = 0; i < sample.length; i++) {
    const b = sample[i];
    if (b === 0 || (b < 9) || (b > 13 && b < 32)) nonPrintable++;
  }
  return sample.length > 0 && nonPrintable === 0;
}

export const ApkZipModifierModal: React.FC<ApkZipModifierModalProps> = ({
  initialNode,
  onSaveArchiveToVfs,
  onClose,
}) => {
  const [archiveName, setArchiveName] = useState<string>(
    initialNode?.name || 'untitled_package.zip'
  );
  const [archivePath, setArchivePath] = useState<string>(
    initialNode?.path || '/storage/emulated/0/KPK_Workspace/untitled_package.zip'
  );

  const [entries, setEntries] = useState<Record<string, Uint8Array>>(() => {
    if (initialNode) {
      try {
        return unpackZipFile(getNodeBytes(initialNode));
      } catch {
        // Fallback if empty/invalid
      }
    }
    return {
      'module.prop': strToU8('id=kpk_custom\nname=KPK Modified Bundle\nversion=1.0\n'),
      'service.sh': strToU8('#!/system/bin/sh\necho "[KPK] Modified archive active"\n'),
    };
  });

  const entryKeys = useMemo(() => Object.keys(entries).sort(), [entries]);
  const [selectedEntry, setSelectedEntry] = useState<string>(() => entryKeys[0] || '');
  const [search, setSearch] = useState('');
  const [entryMode, setEntryMode] = useState<'auto' | 'text' | 'hex'>('auto');
  const [newEntryName, setNewEntryName] = useState('');
  const [showNewEntry, setShowNewEntry] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [compressionLevel, setCompressionLevel] = useState<0 | 6 | 9>(6);

  const replaceFileRef = useRef<HTMLInputElement>(null);
  const openExternalApkRef = useRef<HTMLInputElement>(null);

  const filteredKeys = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entryKeys.filter((k) => (!q ? true : k.toLowerCase().includes(q)));
  }, [entryKeys, search]);

  const activeBytes = selectedEntry ? entries[selectedEntry] : undefined;
  const resolvedMode = useMemo(() => {
    if (!selectedEntry || !activeBytes) return 'text';
    if (entryMode !== 'auto') return entryMode;
    return isLikelyTextEntry(selectedEntry, activeBytes) ? 'text' : 'hex';
  }, [selectedEntry, activeBytes, entryMode]);

  const apkTelemetry = useMemo(() => {
    const isApk = /\.apk$/i.test(archiveName) || entryKeys.some((k) => k === 'AndroidManifest.xml');
    const dexCount = entryKeys.filter((k) => /^classes\d*\.dex$/i.test(k)).length;
    const hasManifest = entryKeys.includes('AndroidManifest.xml');
    const abis = Array.from(
      new Set(
        entryKeys
          .filter((k) => k.startsWith('lib/'))
          .map((k) => k.split('/')[1])
          .filter(Boolean)
      )
    );
    const hasMetaInf = entryKeys.some((k) => k.startsWith('META-INF/'));
    return { isApk, dexCount, hasManifest, abis, hasMetaInf };
  }, [archiveName, entryKeys]);

  const flashNote = (msg: string) => {
    setStatusMsg(msg);
    setTimeout(() => setStatusMsg((prev) => (prev === msg ? null : prev)), 3500);
  };

  const handleOpenExternalArchive = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const parsed = unpackZipFile(buf);
      setArchiveName(file.name);
      setArchivePath(`/storage/emulated/0/Download/${file.name}`);
      setEntries(parsed);
      const first = Object.keys(parsed).sort()[0] || '';
      setSelectedEntry(first);
      flashNote(`Loaded ${file.name} (${Object.keys(parsed).length} entries)`);
    } catch {
      flashNote('Failed to parse file as ZIP/APK archive');
    }
    e.target.value = '';
  };

  const handleInjectFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buf = new Uint8Array(await file.arrayBuffer());
    const targetKey = selectedEntry && file.name === selectedEntry.split('/').pop()
      ? selectedEntry
      : file.name;
    setEntries((prev) => ({ ...prev, [targetKey]: buf }));
    setSelectedEntry(targetKey);
    flashNote(`Injected ${targetKey} (${formatBytes(buf.length)})`);
    e.target.value = '';
  };

  const handleRepackAndSave = async (downloadToo: boolean) => {
    const packed = packZipFile(entries, compressionLevel);
    await onSaveArchiveToVfs(archivePath, archiveName, packed, entryKeys.length);
    if (downloadToo) {
      triggerDownload(
        archiveName,
        packed,
        archiveName.endsWith('.apk') ? 'application/vnd.android.package-archive' : 'application/zip'
      );
    }
    flashNote(
      `Repacked ${archiveName} (${formatBytes(packed.length)}, ${entryKeys.length} entries)`
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-6xl h-[92vh] bg-[#090B10] border border-zinc-800 rounded-t-2xl sm:rounded-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3 bg-[#0E1117] border-b border-zinc-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Archive className="w-5 h-5 text-[#FF5A1F] shrink-0" />
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold text-white truncate">
                Live APK & ZIP Modifier — {archiveName}
              </h2>
              <p className="text-[11px] font-mono-code text-zinc-400 truncate">
                {entryKeys.length} entries ·{' '}
                {apkTelemetry.isApk
                  ? `APK (${apkTelemetry.dexCount} DEX · Manifest: ${apkTelemetry.hasManifest ? 'Yes' : 'No'} · ABIs: ${apkTelemetry.abis.join(', ') || 'universal'})`
                  : 'ZIP Archive'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openExternalApkRef.current?.click()}
              className="h-8 px-3 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-200 hover:bg-zinc-800 flex items-center gap-1.5"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Open Phone APK/ZIP</span>
            </button>
            <input
              ref={openExternalApkRef}
              type="file"
              accept=".apk,.zip,.jar"
              onChange={handleOpenExternalArchive}
              className="hidden"
            />

            <select
              value={compressionLevel}
              onChange={(e) => setCompressionLevel(Number(e.target.value) as 0 | 6 | 9)}
              aria-label="Compression level"
              className="h-8 px-2 rounded-lg bg-black border border-zinc-800 text-xs text-zinc-200"
            >
              <option value={0}>Store (0)</option>
              <option value={6}>Balanced (6)</option>
              <option value={9}>Ultra (9)</option>
            </select>

            <button
              type="button"
              onClick={() => handleRepackAndSave(false)}
              className="h-8 px-3 rounded-lg bg-zinc-800 text-xs font-medium text-white hover:bg-zinc-700 flex items-center gap-1.5"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Save Live</span>
            </button>

            <button
              type="button"
              onClick={() => handleRepackAndSave(true)}
              className="h-8 px-3.5 rounded-lg bg-[#FF5A1F] text-xs font-medium text-white hover:bg-[#e54e17] flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Repack & Export</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="h-8 w-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-zinc-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {statusMsg && (
          <div className="px-4 py-1.5 bg-emerald-950/60 border-b border-emerald-500/30 text-xs font-mono-code text-emerald-300 flex items-center gap-2">
            <PackageCheck className="w-3.5 h-3.5 shrink-0" />
            <span>{statusMsg}</span>
          </div>
        )}

        {/* Body Split */}
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-[320px_1fr] overflow-hidden">
          {/* Archive Entries List */}
          <div className="border-b lg:border-b-0 lg:border-r border-zinc-800 flex flex-col overflow-hidden max-h-[38vh] lg:max-h-none">
            <div className="p-2.5 border-b border-zinc-800 space-y-2 bg-[#0C0F14]">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter entries (Manifest, dex, lib...)"
                  className="w-full h-8 pl-8 pr-2.5 rounded-lg bg-black border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-[#FF5A1F]"
                />
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowNewEntry((s) => !s)}
                  className="flex-1 h-8 px-2 rounded-lg bg-zinc-900 border border-zinc-800 text-[11px] text-zinc-200 hover:bg-zinc-800 flex items-center justify-center gap-1"
                >
                  <FilePlus2 className="w-3.5 h-3.5" />
                  <span>Add Entry</span>
                </button>
                <button
                  type="button"
                  onClick={() => replaceFileRef.current?.click()}
                  className="flex-1 h-8 px-2 rounded-lg bg-zinc-900 border border-zinc-800 text-[11px] text-zinc-200 hover:bg-zinc-800 flex items-center justify-center gap-1"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Inject File</span>
                </button>
                <input
                  ref={replaceFileRef}
                  type="file"
                  onChange={handleInjectFile}
                  className="hidden"
                />
              </div>

              {showNewEntry && (
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    value={newEntryName}
                    onChange={(e) => setNewEntryName(e.target.value)}
                    placeholder="assets/patch.json"
                    className="flex-1 h-8 px-2 rounded bg-black border border-zinc-800 text-xs text-white focus:outline-none focus:border-[#FF5A1F]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const clean = newEntryName.trim();
                      if (!clean) return;
                      setEntries((prev) => ({ ...prev, [clean]: strToU8('') }));
                      setSelectedEntry(clean);
                      setNewEntryName('');
                      setShowNewEntry(false);
                    }}
                    className="h-8 px-2.5 rounded bg-[#FF5A1F] text-xs text-white"
                  >
                    Add
                  </button>
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-zinc-900">
              {filteredKeys.map((key) => {
                const buf = entries[key];
                const isSel = key === selectedEntry;
                return (
                  <div
                    key={key}
                    onClick={() => setSelectedEntry(key)}
                    className={`px-3 py-2 flex items-center justify-between gap-2 cursor-pointer ${
                      isSel ? 'bg-[#FF5A1F]/15' : 'hover:bg-zinc-900/60'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-mono-code text-zinc-100 truncate">{key}</p>
                      <p className="text-[10px] font-mono-code text-zinc-500">
                        {formatBytes(buf.length)} · CRC {computeCrc32(buf)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        const next = { ...entries };
                        delete next[key];
                        setEntries(next);
                        if (selectedEntry === key) {
                          setSelectedEntry(Object.keys(next)[0] || '');
                        }
                        flashNote(`Removed ${key}`);
                      }}
                      title="Delete entry"
                      className="h-7 w-7 rounded flex items-center justify-center text-zinc-500 hover:text-red-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Entry Real-Time Editor */}
          <div className="flex flex-col overflow-hidden p-3 space-y-2.5 overflow-y-auto">
            {!selectedEntry || !activeBytes ? (
              <div className="flex-1 flex items-center justify-center text-xs text-zinc-500">
                Select or add an archive entry to modify it in real time.
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-mono-code text-zinc-300 truncate">
                    Editing Entry: <span className="text-white">{selectedEntry}</span>
                  </div>
                  <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#0E1117] border border-zinc-800">
                    {(['auto', 'text', 'hex'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setEntryMode(m)}
                        className={`h-7 px-2.5 rounded text-xs capitalize ${
                          entryMode === m ? 'bg-[#FF5A1F] text-white' : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>

                {resolvedMode === 'hex' ? (
                  <HexEditorPane
                    fileName={selectedEntry.split('/').pop() || selectedEntry}
                    bytes={activeBytes}
                    onChangeBytes={(nextBytes) => {
                      setEntries((prev) => ({ ...prev, [selectedEntry]: nextBytes }));
                    }}
                  />
                ) : (
                  <textarea
                    value={strFromU8(activeBytes, true)}
                    onChange={(e) => {
                      setEntries((prev) => ({
                        ...prev,
                        [selectedEntry]: strToU8(e.target.value),
                      }));
                    }}
                    spellCheck={false}
                    className="flex-1 min-h-[340px] p-3 rounded-xl bg-black border border-zinc-800 text-xs font-mono-code text-zinc-100 leading-relaxed focus:outline-none focus:border-[#FF5A1F]"
                  />
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export function encodeArchiveBase64(bytes: Uint8Array): string {
  return bytesToBase64(bytes);
}
