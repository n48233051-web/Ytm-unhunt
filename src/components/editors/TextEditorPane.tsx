import React, { useState } from 'react';
import { WrapText } from 'lucide-react';

interface TextEditorPaneProps {
  path: string;
  content: string;
  permissionsLabel: string;
  ownerLabel: string;
  onChange: (nextContent: string) => void;
}

export const TextEditorPane: React.FC<TextEditorPaneProps> = ({
  path,
  content,
  permissionsLabel,
  ownerLabel,
  onChange,
}) => {
  const [wordWrap, setWordWrap] = useState(true);
  const [fontSize, setFontSize] = useState<'12px' | '14px' | '16px'>('14px');

  const lines = content ? content.split('\n') : [''];
  const words = content.trim() ? content.trim().split(/\s+/).length : 0;
  const hasCrlf = content.includes('\r\n');

  const applyTransform = (fn: (text: string) => string) => {
    onChange(fn(content));
  };

  return (
    <div className="rounded-xl border border-zinc-800/90 bg-[#060709] overflow-hidden flex flex-col">
      {/* Text Editor Action Bar */}
      <div className="px-3 py-2 bg-[#0E1117] border-b border-zinc-800/80 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setWordWrap((w) => !w)}
            className={`h-8 px-2.5 rounded text-xs border flex items-center gap-1 ${
              wordWrap
                ? 'bg-[#FF5A1F]/15 border-[#FF5A1F]/50 text-[#FF5A1F]'
                : 'bg-zinc-900 border-zinc-800 text-zinc-300'
            }`}
          >
            <WrapText className="w-3.5 h-3.5" />
            <span>{wordWrap ? 'Wrap: ON' : 'Wrap: OFF'}</span>
          </button>

          <div className="flex items-center rounded bg-zinc-900 border border-zinc-800 p-0.5">
            {(['12px', '14px', '16px'] as const).map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => setFontSize(sz)}
                className={`h-7 px-2 rounded text-[11px] ${
                  fontSize === sz ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-white'
                }`}
              >
                {sz}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() =>
              applyTransform((t) => (hasCrlf ? t.replace(/\r\n/g, '\n') : t.replace(/\r?\n/g, '\r\n')))
            }
            className="h-8 px-2.5 rounded bg-zinc-900 border border-zinc-800 text-xs text-zinc-300 hover:text-white"
          >
            {hasCrlf ? 'CRLF -> LF' : 'LF -> CRLF'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => applyTransform((t) => t.split('\n').sort().join('\n'))}
            className="h-8 px-2.5 rounded bg-zinc-900 border border-zinc-800 text-xs text-zinc-300 hover:text-white"
          >
            Sort A-Z
          </button>
          <button
            type="button"
            onClick={() => applyTransform((t) => Array.from(new Set(t.split('\n'))).join('\n'))}
            className="h-8 px-2.5 rounded bg-zinc-900 border border-zinc-800 text-xs text-zinc-300 hover:text-white"
          >
            Dedup
          </button>
          <button
            type="button"
            onClick={() => applyTransform((t) => t.split('\n').map((l) => l.trimEnd()).join('\n'))}
            className="h-8 px-2.5 rounded bg-zinc-900 border border-zinc-800 text-xs text-zinc-300 hover:text-white"
          >
            Trim
          </button>
          <button
            type="button"
            onClick={() => applyTransform((t) => t.toUpperCase())}
            className="h-8 px-2.5 rounded bg-zinc-900 border border-zinc-800 text-xs text-zinc-300 hover:text-white"
          >
            UPPER
          </button>
          <button
            type="button"
            onClick={() => applyTransform((t) => t.toLowerCase())}
            className="h-8 px-2.5 rounded bg-zinc-900 border border-zinc-800 text-xs text-zinc-300 hover:text-white"
          >
            lower
          </button>
        </div>
      </div>

      {/* Plain Text Surface */}
      <textarea
        value={content}
        onChange={(e) => onChange(e.target.value)}
        spellCheck={false}
        style={{ fontSize }}
        className={`w-full min-h-[420px] max-h-[540px] p-4 bg-transparent text-zinc-100 leading-relaxed focus:outline-none resize-y ${
          wordWrap ? 'whitespace-pre-wrap' : 'whitespace-pre overflow-x-auto'
        }`}
      />

      {/* Footer Metrics */}
      <div className="px-3 py-2 bg-[#0E1117] border-t border-zinc-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-code text-zinc-400 tabular-nums">
        <span className="truncate">{path} · {permissionsLabel} · {ownerLabel}</span>
        <span>
          {lines.length} lines · {words} words · {content.length} chars · {hasCrlf ? 'CRLF' : 'LF'}
        </span>
      </div>
    </div>
  );
};
