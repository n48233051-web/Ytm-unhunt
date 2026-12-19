import React from 'react';
import { Cpu, FileCode2, FolderTree, ShieldCheck, Terminal } from 'lucide-react';
import { TabId } from '../types/kpk';

interface BottomNavProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
}

const TABS: { id: TabId; label: string; Icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'files', label: 'File Manager', Icon: FolderTree },
  { id: 'commands', label: 'Commands Runner', Icon: Terminal },
  { id: 'executor', label: 'Kernel Executor', Icon: Cpu },
  { id: 'editor', label: 'Linux Editor', Icon: FileCode2 },
  { id: 'kopam', label: 'KOPAM & Kernel Control', Icon: ShieldCheck },
];

export const BottomNav: React.FC<BottomNavProps> = ({ activeTab, onSelectTab }) => {
  return (
    <nav
      aria-label="Primary Navigation"
      className="fixed bottom-0 left-0 right-0 z-40 h-14 bg-black/95 backdrop-blur-md border-t border-zinc-800/90"
    >
      <div className="max-w-5xl mx-auto h-full grid grid-cols-5 items-center">
        {TABS.map(({ id, label, Icon }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelectTab(id)}
              aria-label={label}
              title={label}
              aria-current={isActive ? 'page' : undefined}
              className={`relative h-full min-h-[44px] min-w-[44px] flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#FF5A1F] ${
                isActive ? 'text-[#FF5A1F]' : 'text-zinc-500 hover:text-zinc-200'
              }`}
            >
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 bg-[#FF5A1F]"
                />
              )}
              <Icon className="w-5 h-5" />
            </button>
          );
        })}
      </div>
    </nav>
  );
};
