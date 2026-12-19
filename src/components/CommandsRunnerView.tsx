import React, { useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Play, Search, Terminal as TerminalIcon, Trash2 } from 'lucide-react';
import { COMMAND_CATALOG, CommandEntry } from '../data/commandCatalog';
import {
  DeviceTelemetry,
  ExecutorModule,
  PermissionState,
  VfsNode,
} from '../types/kpk';
import { executeCommand } from '../utils/commandEngine';

interface CommandsRunnerViewProps {
  nodes: VfsNode[];
  permissions: PermissionState;
  telemetry: DeviceTelemetry;
  modules: ExecutorModule[];
  envProps: Record<string, string>;
  sysctlMap: Record<string, string>;
  onUpdateNodes: (nodes: VfsNode[]) => void;
  onUpdatePermissions: (patch: Partial<PermissionState>) => void;
  onUpdateTelemetry: (patch: Partial<DeviceTelemetry>) => void;
  onUpdateProps: (props: Record<string, string>) => void;
  onUpdateSysctl: (sysctl: Record<string, string>) => void;
  onTriggerModule: (path: string) => void;
  onAudit: (action: string, target: string, outcome: 'ALLOWED' | 'BLOCKED' | 'SYSTEMLESS') => void;
}

interface TermLine {
  id: string;
  kind: 'prompt' | 'out' | 'err';
  text: string;
}

const CMD_CATEGORIES = [
  'All',
  'KOPAM & Perms',
  'ADB & Root',
  'Filesystem',
  'Kernel & Sysctl',
  'Modules & Drivers',
  'Android System',
  'Text & Binary',
  'Network & I/O',
  'BusyBox & Toybox',
] as const;

export const CommandsRunnerView: React.FC<CommandsRunnerViewProps> = ({
  nodes,
  permissions,
  telemetry,
  modules,
  envProps,
  sysctlMap,
  onUpdateNodes,
  onUpdatePermissions,
  onUpdateTelemetry,
  onUpdateProps,
  onUpdateSysctl,
  onTriggerModule,
  onAudit,
}) => {
  const [cwd, setCwd] = useState('/storage/emulated/0/KPK_Workspace');
  const [input, setInput] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const [lines, setLines] = useState<TermLine[]>([
    {
      id: 'boot-1',
      kind: 'out',
      text: `KPK Shell (${telemetry.arch} · ${telemetry.bitness}) · Kernel ${telemetry.kernelVersion}`,
    },
    {
      id: 'boot-2',
      kind: 'out',
      text: `${COMMAND_CATALOG.length} executable commands indexed. Type "help", "kopam status", or pick any command from the library.`,
    },
  ]);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<(typeof CMD_CATEGORIES)[number]>('All');
  const [mobileView, setMobileView] = useState<'shell' | 'library'>('shell');
  const scrollRef = useRef<HTMLDivElement>(null);

  const filteredCommands = useMemo(() => {
    const q = search.trim().toLowerCase();
    return COMMAND_CATALOG.filter((item) => {
      if (category !== 'All' && item.category !== category) return false;
      if (q && !item.cmd.toLowerCase().includes(q) && !item.description.toLowerCase().includes(q)) return false;
      return true;
    }).slice(0, 120);
  }, [search, category]);

  const totalMatching = useMemo(() => {
    const q = search.trim().toLowerCase();
    return COMMAND_CATALOG.filter((item) => {
      if (category !== 'All' && item.category !== category) return false;
      if (q && !item.cmd.toLowerCase().includes(q) && !item.description.toLowerCase().includes(q)) return false;
      return true;
    }).length;
  }, [search, category]);

  const runCmdText = async (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;

    setHistory((prev) => [trimmed, ...prev.slice(0, 99)]);
    setHistoryIdx(-1);
    setInput('');

    const promptTag = `${permissions.rootDetected ? 'root' : 'kopam'}@kpk:${cwd}$ ${trimmed}`;
    const result = await executeCommand(trimmed, {
      cwd,
      nodes,
      permissions,
      telemetry,
      modules,
      envProps,
      sysctlMap,
    });

    if (result.clearScreen) {
      setLines([]);
      return;
    }

    if (result.newCwd) setCwd(result.newCwd);
    if (result.updatedNodes) onUpdateNodes(result.updatedNodes);
    if (result.updatedPermissions) onUpdatePermissions(result.updatedPermissions);
    if (result.updatedTelemetry) onUpdateTelemetry(result.updatedTelemetry);
    if (result.updatedProps) onUpdateProps(result.updatedProps);
    if (result.updatedSysctl) onUpdateSysctl(result.updatedSysctl);
    if (result.triggerModulePath) onTriggerModule(result.triggerModulePath);

    onAudit('CMD_EXEC', trimmed, result.error ? 'BLOCKED' : 'ALLOWED');

    setLines((prev) => {
      const next: TermLine[] = [
        ...prev,
        { id: `p-${Date.now()}-${Math.random()}`, kind: 'prompt', text: promptTag },
      ];
      if (result.output) {
        next.push({
          id: `o-${Date.now()}-${Math.random()}`,
          kind: result.error ? 'err' : 'out',
          text: result.output,
        });
      }
      return next.slice(-250);
    });

    setTimeout(() => {
      scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
    }, 30);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      runCmdText(input);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const nextIdx = Math.min(historyIdx + 1, history.length - 1);
      if (history[nextIdx] !== undefined) {
        setHistoryIdx(nextIdx);
        setInput(history[nextIdx]);
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      const nextIdx = historyIdx - 1;
      if (nextIdx < 0) {
        setHistoryIdx(-1);
        setInput('');
      } else {
        setHistoryIdx(nextIdx);
        setInput(history[nextIdx] ?? '');
      }
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-5 py-4 pb-20 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-semibold text-white">Commands Runner</h1>
          <p className="text-xs text-zinc-400 tabular-nums">
            {COMMAND_CATALOG.length.toLocaleString()} working Linux, ADB, KOPAM & Kernel commands · Grant ADB root permissions & mutate live files
          </p>
        </div>

        <div className="flex items-center gap-1.5 lg:hidden">
          <button
            type="button"
            onClick={() => setMobileView('shell')}
            className={`h-8 px-3 rounded-md text-xs font-medium ${
              mobileView === 'shell' ? 'bg-[#FF5A1F] text-white' : 'bg-zinc-900 text-zinc-400'
            }`}
          >
            Terminal
          </button>
          <button
            type="button"
            onClick={() => setMobileView('library')}
            className={`h-8 px-3 rounded-md text-xs font-medium ${
              mobileView === 'library' ? 'bg-[#FF5A1F] text-white' : 'bg-zinc-900 text-zinc-400'
            }`}
          >
            1,050+ Library
          </button>
        </div>
      </div>

      {/* Quick Privilege & Probe Bar */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {[
          'kopam grant --all',
          'adb root',
          'adb shell chmod 777 /data/local/tmp',
          'uname -a',
          'lsmod',
          'getprop ro.product.cpu.abi',
          'df -h',
        ].map((preset) => (
          <button
            key={preset}
            type="button"
            onClick={() => runCmdText(preset)}
            className="h-8 px-3 rounded-lg bg-[#0D1015] border border-zinc-800 text-xs font-mono-code text-zinc-300 hover:border-[#FF5A1F] hover:text-white whitespace-nowrap shrink-0 transition-colors"
          >
            {preset}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1.25fr_1fr] gap-4">
        {/* Terminal Console */}
        <section
          className={`flex flex-col rounded-xl border border-zinc-800/90 bg-[#060709] overflow-hidden min-h-[440px] lg:h-[560px] ${
            mobileView === 'shell' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <div className="px-3 py-2.5 bg-[#0E1117] border-b border-zinc-800/80 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-mono-code text-zinc-300 truncate">
              <TerminalIcon className="w-3.5 h-3.5 text-[#FF5A1F] shrink-0" />
              <span className="truncate">{cwd}</span>
            </div>
            <button
              type="button"
              onClick={() => setLines([])}
              className="h-7 px-2 rounded text-xs text-zinc-400 hover:text-white hover:bg-zinc-800 flex items-center gap-1"
            >
              <Trash2 className="w-3 h-3" />
              <span>Clear</span>
            </button>
          </div>

          <div ref={scrollRef} className="flex-1 p-3 overflow-y-auto space-y-1.5 font-mono-code text-xs">
            {lines.map((line) => (
              <pre
                key={line.id}
                className={`whitespace-pre-wrap break-words leading-relaxed ${
                  line.kind === 'prompt'
                    ? 'text-[#FF5A1F] font-medium pt-1'
                    : line.kind === 'err'
                      ? 'text-red-400'
                      : 'text-zinc-200'
                }`}
              >
                {line.text}
              </pre>
            ))}
          </div>

          <div className="p-2.5 bg-[#0E1117] border-t border-zinc-800/80 flex items-center gap-2">
            <span className="text-xs font-mono-code text-[#FF5A1F] shrink-0">$</span>
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Enter command (e.g. adb root, kopam unlock /etc, ls -la)..."
              className="flex-1 bg-transparent text-xs font-mono-code text-white placeholder:text-zinc-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => runCmdText(input)}
              className="h-8 px-3 rounded-lg bg-[#FF5A1F] text-white text-xs font-medium hover:bg-[#e54e17] flex items-center gap-1 shrink-0"
            >
              <CornerDownLeft className="w-3.5 h-3.5" />
              <span>Run</span>
            </button>
          </div>
        </section>

        {/* 1,050+ Command Catalog */}
        <section
          className={`flex flex-col rounded-xl border border-zinc-800/90 bg-[#0A0C10] overflow-hidden min-h-[440px] lg:h-[560px] ${
            mobileView === 'library' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <div className="p-3 border-b border-zinc-800/80 space-y-2.5 bg-[#0E1117]">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-white">Command Library</span>
              <span className="text-[11px] font-mono-code text-zinc-400 tabular-nums">
                {totalMatching.toLocaleString()} matching
              </span>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search 1,050+ commands (adb, sysctl, toybox, pm, chmod...)"
                className="w-full h-9 pl-8 pr-3 rounded-lg bg-black border border-zinc-800 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#FF5A1F]"
              />
            </div>
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {CMD_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`h-7 px-2.5 rounded-md text-[11px] whitespace-nowrap shrink-0 transition-colors ${
                    category === cat
                      ? 'bg-[#FF5A1F] text-white font-medium'
                      : 'bg-zinc-900 text-zinc-400 hover:text-white'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-zinc-900">
            {filteredCommands.map((entry: CommandEntry) => (
              <div
                key={entry.id}
                className="px-3 py-2.5 flex items-center justify-between gap-2 hover:bg-zinc-900/60 transition-colors"
              >
                <div className="min-w-0">
                  <p className="text-xs font-mono-code text-zinc-100 truncate">{entry.cmd}</p>
                  <p className="text-[11px] text-zinc-500 truncate">
                    {entry.category} · {entry.description}
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setInput(entry.cmd);
                      setMobileView('shell');
                    }}
                    className="h-7 px-2 rounded bg-zinc-900 border border-zinc-800 text-[11px] text-zinc-300 hover:text-white"
                  >
                    Stage
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileView('shell');
                      runCmdText(entry.cmd);
                    }}
                    className="h-7 px-2.5 rounded bg-[#FF5A1F]/15 border border-[#FF5A1F]/40 text-[11px] font-medium text-[#FF5A1F] hover:bg-[#FF5A1F] hover:text-white flex items-center gap-1 transition-colors"
                  >
                    <Play className="w-3 h-3" />
                    <span>Run</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};
