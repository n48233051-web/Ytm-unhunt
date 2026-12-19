import React from 'react';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { DeviceTelemetry, PermissionState } from '../types/kpk';

interface TopBarProps {
  telemetry: DeviceTelemetry;
  permissions: PermissionState;
  onOpenKopam: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({ telemetry, permissions, onOpenKopam }) => {
  const rootLabel = permissions.rootDetected ? 'Root: Active (su)' : 'Root: None';

  return (
    <header className="sticky top-0 z-30 h-12 bg-black/95 backdrop-blur-md border-b border-zinc-800/80 px-3 sm:px-5 flex items-center justify-between gap-4">
      <div className="flex items-baseline gap-2.5 min-w-0 shrink-0">
        <span className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap">
          KPK
        </span>
        <span className="hidden sm:inline text-xs text-zinc-500 whitespace-nowrap">
          Kernel Pain Killer
        </span>
      </div>

      <div className="flex items-center gap-2 sm:gap-3 text-[11px] sm:text-xs font-mono-code text-zinc-400 overflow-x-auto no-scrollbar whitespace-nowrap">
        <span className={permissions.rootDetected ? 'text-amber-400' : 'text-zinc-300'}>
          {rootLabel}
        </span>
        <span className="text-zinc-700" aria-hidden="true">·</span>
        <span className="text-zinc-200">
          {telemetry.bitness} ({telemetry.arch.split('-')[0]})
        </span>
        <span className="text-zinc-700" aria-hidden="true">·</span>
        <span className="text-zinc-400 truncate max-w-[140px] sm:max-w-[220px]" title={telemetry.kernelVersion}>
          {telemetry.kernelVersion}
        </span>
      </div>

      <button
        type="button"
        onClick={onOpenKopam}
        className={`shrink-0 h-8 px-3 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F] ${
          permissions.kopamGranted
            ? 'bg-zinc-900 text-emerald-400 border border-emerald-500/30 hover:bg-zinc-800'
            : 'bg-[#FF5A1F] text-white hover:bg-[#e54e17]'
        }`}
      >
        {permissions.kopamGranted ? (
          <>
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            <span>KOPAM On</span>
          </>
        ) : (
          <>
            <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
            <span>Grant KOPAM</span>
          </>
        )}
      </button>
    </header>
  );
};
