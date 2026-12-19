import React, { useMemo, useRef, useState } from 'react';
import { Braces, Play, Sparkles } from 'lucide-react';

interface CodeEditorPaneProps {
  path: string;
  name: string;
  content: string;
  onChange: (nextContent: string) => void;
  onExecutePayload?: () => void;
}

type LangId = 'shell' | 'c' | 'json' | 'xml' | 'prop';

function detectLang(name: string): LangId {
  if (/\.json$/i.test(name)) return 'json';
  if (/\.xml$/i.test(name)) return 'xml';
  if (/\.(kpm|ko|c|h)$/i.test(name)) return 'c';
  if (/\.(prop|ini|conf|hosts|fstab|rc)$/i.test(name)) return 'prop';
  return 'shell';
}

function highlightLineTokens(line: string, lang: LangId): React.ReactNode {
  if (!line) return ' ';
  const trimmed = line.trim();

  // Comments
  if ((lang === 'shell' || lang === 'prop') && trimmed.startsWith('#')) {
    return <span className="text-zinc-500 italic">{line}</span>;
  }
  if (lang === 'c' && (trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*'))) {
    return <span className="text-zinc-500 italic">{line}</span>;
  }

  // Key=Value properties
  if (lang === 'prop' && line.includes('=')) {
    const idx = line.indexOf('=');
    return (
      <>
        <span className="text-amber-300">{line.slice(0, idx)}</span>
        <span className="text-zinc-500">=</span>
        <span className="text-emerald-300">{line.slice(idx + 1)}</span>
      </>
    );
  }

  // Tokenize strings, keywords, numbers
  const parts = line.split(/("[^"]*"|'[^']*'|\b(?:if|then|fi|else|for|do|done|echo|export|return|static|int|long|const|void|char|true|false|null|on|boot|service|KPM_NAME|KPM_VERSION|MODULE_LICENSE|pr_info|printk)\b|\b\d+\b)/g);

  return parts.map((part, i) => {
    if (!part) return null;
    if ((part.startsWith('"') && part.endsWith('"')) || (part.startsWith("'") && part.endsWith("'"))) {
      return <span key={i} className="text-emerald-300">{part}</span>;
    }
    if (/^(if|then|fi|else|for|do|done|echo|export|return|static|int|long|const|void|char|true|false|null|on|boot|service|KPM_NAME|KPM_VERSION|MODULE_LICENSE|pr_info|printk)$/.test(part)) {
      return <span key={i} className="text-[#FF5A1F] font-semibold">{part}</span>;
    }
    if (/^\d+$/.test(part)) {
      return <span key={i} className="text-sky-300">{part}</span>;
    }
    return <span key={i} className="text-zinc-100">{part}</span>;
  });
}

export const CodeEditorPane: React.FC<CodeEditorPaneProps> = ({
  path,
  name,
  content,
  onChange,
  onExecutePayload,
}) => {
  const [lang, setLang] = useState<LangId>(() => detectLang(name));
  const [formatErr, setFormatErr] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const preRef = useRef<HTMLPreElement>(null);

  const lines = useMemo(() => content.split('\n'), [content]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = content.slice(0, start) + '  ' + content.slice(end);
      onChange(next);
      requestAnimationFrame(() => {
        el.selectionStart = el.selectionEnd = start + 2;
      });
    }
  };

  const syncScroll = () => {
    if (textareaRef.current && preRef.current) {
      preRef.current.scrollTop = textareaRef.current.scrollTop;
      preRef.current.scrollLeft = textareaRef.current.scrollLeft;
    }
  };

  const formatCode = () => {
    setFormatErr(null);
    if (lang === 'json') {
      try {
        onChange(JSON.stringify(JSON.parse(content), null, 2));
      } catch (err) {
        setFormatErr(`JSON Syntax Error: ${(err as Error).message}`);
      }
    } else {
      onChange(
        content
          .split('\n')
          .map((l) => l.trimEnd())
          .join('\n')
      );
    }
  };

  const insertSnippet = (snippet: string) => {
    const el = textareaRef.current;
    if (!el) {
      onChange(content + '\n' + snippet);
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const next = content.slice(0, start) + snippet + content.slice(end);
    onChange(next);
  };

  return (
    <div className="rounded-xl border border-zinc-800/90 bg-[#060709] overflow-hidden flex flex-col">
      {/* Code Toolbar */}
      <div className="px-3 py-2 bg-[#0E1117] border-b border-zinc-800/80 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <select
            value={lang}
            onChange={(e) => setLang(e.target.value as LangId)}
            aria-label="Syntax language"
            className="h-8 px-2.5 rounded bg-black border border-zinc-800 text-xs font-mono-code text-zinc-200 focus:outline-none focus:border-[#FF5A1F]"
          >
            <option value="shell">Shell (.sh)</option>
            <option value="c">Kernel C / KPM</option>
            <option value="json">JSON</option>
            <option value="prop">Linux Config / Prop</option>
            <option value="xml">XML / Manifest</option>
          </select>

          <button
            type="button"
            onClick={formatCode}
            className="h-8 px-2.5 rounded bg-zinc-900 border border-zinc-800 text-xs text-zinc-200 hover:bg-zinc-800 flex items-center gap-1"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Format</span>
          </button>

          <button
            type="button"
            onClick={() => insertSnippet('#!/system/bin/sh\necho "[KOPAM] Hook Active"\n')}
            className="h-8 px-2.5 rounded bg-zinc-900 border border-zinc-800 text-xs text-zinc-300 hover:text-white flex items-center gap-1"
          >
            <Braces className="w-3.5 h-3.5" />
            <span>+SH Header</span>
          </button>

          <button
            type="button"
            onClick={() => insertSnippet('KPM_NAME("kpk_hook");\nKPM_VERSION("1.0.0");\n')}
            className="h-8 px-2.5 rounded bg-zinc-900 border border-zinc-800 text-xs text-zinc-300 hover:text-white"
          >
            +KPM Stub
          </button>
        </div>

        {onExecutePayload && (
          <button
            type="button"
            onClick={onExecutePayload}
            className="h-8 px-3 rounded bg-emerald-500/15 border border-emerald-500/40 text-xs font-medium text-emerald-300 hover:bg-emerald-500/25 flex items-center gap-1"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Run in Executor</span>
          </button>
        )}
      </div>

      {formatErr && (
        <div className="px-3 py-1.5 bg-red-950/50 border-b border-red-500/30 text-xs font-mono-code text-red-300">
          {formatErr}
        </div>
      )}

      {/* Line Numbers + Syntax Highlighted Overlay Editor */}
      <div className="flex min-h-[420px] max-h-[540px] font-mono-code text-xs relative overflow-hidden">
        <div className="py-3 px-2.5 bg-[#0A0C10] border-r border-zinc-900 text-right text-zinc-600 select-none shrink-0 overflow-hidden">
          {lines.map((_, i) => (
            <div key={i} className="leading-6">
              {i + 1}
            </div>
          ))}
        </div>

        <div className="relative flex-1 overflow-hidden">
          <pre
            ref={preRef}
            aria-hidden="true"
            className="absolute inset-0 p-3 m-0 leading-6 whitespace-pre overflow-auto pointer-events-none"
          >
            {lines.map((line, idx) => (
              <div key={idx}>{highlightLineTokens(line, lang)}</div>
            ))}
          </pre>

          <textarea
            ref={textareaRef}
            value={content}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={handleKeyDown}
            onScroll={syncScroll}
            spellCheck={false}
            wrap="off"
            className="relative z-10 w-full h-full min-h-[420px] p-3 bg-transparent text-transparent caret-[#FF5A1F] leading-6 whitespace-pre overflow-auto resize-none focus:outline-none selection:bg-[#FF5A1F]/30"
          />
        </div>
      </div>

      <div className="px-3 py-2 bg-[#0E1117] border-t border-zinc-800/80 flex items-center justify-between text-[11px] font-mono-code text-zinc-400 tabular-nums">
        <span className="truncate">{path}</span>
        <span>Lang: {lang.toUpperCase()} · {lines.length} lines · Tab = 2 spaces</span>
      </div>
    </div>
  );
};
