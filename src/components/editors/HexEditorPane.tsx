import React, { useMemo, useState } from 'react';
import { Download, Plus, Search, Trash2 } from 'lucide-react';
import { triggerDownload } from '../../utils/fileOps';

interface HexEditorPaneProps {
  fileName: string;
  bytes: Uint8Array;
  onChangeBytes: (nextBytes: Uint8Array) => void;
}

export const HexEditorPane: React.FC<HexEditorPaneProps> = ({
  fileName,
  bytes,
  onChangeBytes,
}) => {
  const [selectedIdx, setSelectedIdx] = useState<number>(0);
  const [hexInput, setHexInput] = useState<string>(
    bytes[0] !== undefined ? bytes[0].toString(16).padStart(2, '0').toUpperCase() : '00'
  );
  const [searchHex, setSearchHex] = useState('');
  const [gotoOffset, setGotoOffset] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const safeIdx = Math.min(selectedIdx, Math.max(0, bytes.length - 1));
  const selectedByte = bytes[safeIdx] ?? 0;

  const inspector = useMemo(() => {
    if (bytes.length === 0) {
      return { u8: 0, u16: 0, u32: 0, bin: '00000000', ascii: '.' };
    }
    const b0 = bytes[safeIdx] ?? 0;
    const b1 = bytes[safeIdx + 1] ?? 0;
    const b2 = bytes[safeIdx + 2] ?? 0;
    const b3 = bytes[safeIdx + 3] ?? 0;
    const u16 = b0 | (b1 << 8);
    const u32 = (b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) >>> 0;
    return {
      u8: b0,
      u16,
      u32,
      bin: b0.toString(2).padStart(8, '0'),
      ascii: b0 >= 32 && b0 <= 126 ? String.fromCharCode(b0) : '.',
    };
  }, [bytes, safeIdx]);

  const selectOffset = (idx: number) => {
    if (idx < 0 || idx >= bytes.length) return;
    setSelectedIdx(idx);
    setHexInput(bytes[idx].toString(16).padStart(2, '0').toUpperCase());
  };

  const applyPatch = (valStr: string) => {
    const val = parseInt(valStr, 16);
    if (Number.isNaN(val) || val < 0 || val > 255 || bytes.length === 0) return;
    const next = new Uint8Array(bytes);
    next[safeIdx] = val;
    onChangeBytes(next);
    setStatusMsg(`Patched 0x${safeIdx.toString(16).padStart(4, '0')} -> 0x${val.toString(16).padStart(2, '0').toUpperCase()}`);
  };

  const insertByteAfter = (val = 0x00) => {
    const next = new Uint8Array(bytes.length + 1);
    if (bytes.length === 0) {
      next[0] = val;
      onChangeBytes(next);
      selectOffset(0);
      return;
    }
    next.set(bytes.slice(0, safeIdx + 1));
    next[safeIdx + 1] = val;
    next.set(bytes.slice(safeIdx + 1), safeIdx + 2);
    onChangeBytes(next);
    setSelectedIdx(safeIdx + 1);
    setHexInput(val.toString(16).padStart(2, '0').toUpperCase());
    setStatusMsg(`Inserted 0x${val.toString(16).padStart(2, '0').toUpperCase()} at 0x${(safeIdx + 1).toString(16).padStart(4, '0')}`);
  };

  const deleteByteAt = () => {
    if (bytes.length === 0) return;
    const next = new Uint8Array(bytes.length - 1);
    next.set(bytes.slice(0, safeIdx));
    next.set(bytes.slice(safeIdx + 1), safeIdx);
    onChangeBytes(next);
    setSelectedIdx(Math.max(0, Math.min(safeIdx, next.length - 1)));
    setStatusMsg(`Deleted byte at 0x${safeIdx.toString(16).padStart(4, '0')}`);
  };

  const appendZeroBlock = () => {
    const next = new Uint8Array(bytes.length + 16);
    next.set(bytes);
    onChangeBytes(next);
    setStatusMsg('Appended 16 zero bytes (0x00)');
  };

  const handleFindHex = () => {
    const clean = searchHex.trim().replace(/^0x/i, '');
    if (!clean) return;
    const hexTokens = clean.split(/\s+/);
    const isPureHex = hexTokens.every((t) => /^[0-9a-fA-F]{2}$/.test(t));
    const needle = isPureHex
      ? hexTokens.map((t) => parseInt(t, 16))
      : Array.from(clean).map((c) => c.charCodeAt(0));

    for (let i = safeIdx + 1; i <= bytes.length - needle.length; i++) {
      if (needle.every((b, j) => bytes[i + j] === b)) {
        selectOffset(i);
        setStatusMsg(`Match found at 0x${i.toString(16).padStart(4, '0')}`);
        return;
      }
    }
    for (let i = 0; i <= Math.min(safeIdx, bytes.length - needle.length); i++) {
      if (needle.every((b, j) => bytes[i + j] === b)) {
        selectOffset(i);
        setStatusMsg(`Match wrapped at 0x${i.toString(16).padStart(4, '0')}`);
        return;
      }
    }
    setStatusMsg('Pattern not found');
  };

  const handleGoto = () => {
    const parsed = parseInt(gotoOffset.trim().replace(/^0x/i, ''), 16);
    if (!Number.isNaN(parsed) && parsed >= 0 && parsed < bytes.length) {
      selectOffset(parsed);
      setStatusMsg(`Jumped to 0x${parsed.toString(16).padStart(4, '0')}`);
    } else {
      setStatusMsg('Offset out of range');
    }
  };

  const rowCount = Math.ceil(Math.min(bytes.length, 2048) / 16);

  return (
    <div className="rounded-xl border border-zinc-800/90 bg-[#060709] overflow-hidden flex flex-col">
      {/* Hex Toolbar */}
      <div className="px-3 py-2.5 bg-[#0E1117] border-b border-zinc-800/80 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1">
            <input
              type="text"
              value={gotoOffset}
              onChange={(e) => setGotoOffset(e.target.value)}
              placeholder="Offset (0x10)"
              className="w-28 h-8 px-2 rounded bg-black border border-zinc-800 text-xs font-mono-code text-white focus:outline-none focus:border-[#FF5A1F]"
            />
            <button
              type="button"
              onClick={handleGoto}
              className="h-8 px-2.5 rounded bg-zinc-900 border border-zinc-800 text-xs text-zinc-200 hover:bg-zinc-800"
            >
              Go
            </button>
          </div>

          <div className="flex items-center gap-1">
            <input
              type="text"
              value={searchHex}
              onChange={(e) => setSearchHex(e.target.value)}
              placeholder="Find hex (7F 45) or text"
              className="w-40 h-8 px-2 rounded bg-black border border-zinc-800 text-xs font-mono-code text-white focus:outline-none focus:border-[#FF5A1F]"
            />
            <button
              type="button"
              onClick={handleFindHex}
              className="h-8 px-2.5 rounded bg-zinc-900 border border-zinc-800 text-xs text-zinc-200 hover:bg-zinc-800 flex items-center gap-1"
            >
              <Search className="w-3 h-3" />
              <span>Find</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => insertByteAfter(0x00)}
            className="h-8 px-2.5 rounded bg-zinc-900 border border-zinc-800 text-xs text-zinc-200 hover:bg-zinc-800 flex items-center gap-1"
          >
            <Plus className="w-3 h-3" />
            <span>Insert 0x00</span>
          </button>
          <button
            type="button"
            onClick={appendZeroBlock}
            className="h-8 px-2.5 rounded bg-zinc-900 border border-zinc-800 text-xs text-zinc-200 hover:bg-zinc-800"
          >
            +16B Pad
          </button>
          <button
            type="button"
            onClick={deleteByteAt}
            className="h-8 px-2.5 rounded bg-zinc-900 border border-zinc-800 text-xs text-red-400 hover:bg-zinc-800 flex items-center gap-1"
          >
            <Trash2 className="w-3 h-3" />
            <span>Del Byte</span>
          </button>
          <button
            type="button"
            onClick={() => triggerDownload(fileName, bytes)}
            className="h-8 px-2.5 rounded bg-zinc-900 border border-zinc-800 text-xs text-zinc-200 hover:bg-zinc-800 flex items-center gap-1"
          >
            <Download className="w-3 h-3" />
            <span>Export Bin</span>
          </button>
        </div>
      </div>

      {/* Selected Byte Patch & Data Inspector */}
      <div className="px-3 py-2 bg-[#11151D] border-b border-zinc-800/80 flex flex-wrap items-center justify-between gap-3 text-xs font-mono-code">
        <div className="flex items-center gap-2">
          <span className="text-zinc-400">
            Offset 0x{safeIdx.toString(16).padStart(4, '0').toUpperCase()}:
          </span>
          <input
            type="text"
            maxLength={2}
            value={hexInput}
            onChange={(e) => setHexInput(e.target.value.replace(/[^0-9a-fA-F]/g, '').toUpperCase())}
            className="w-12 h-7 px-1.5 rounded bg-black border border-[#FF5A1F] text-white text-center uppercase focus:outline-none"
          />
          <button
            type="button"
            onClick={() => applyPatch(hexInput)}
            className="h-7 px-3 rounded bg-[#FF5A1F] text-white text-xs font-medium hover:bg-[#e54e17]"
          >
            Patch
          </button>
          <button
            type="button"
            onClick={() => applyPatch('90')}
            className="h-7 px-2 rounded bg-zinc-900 border border-zinc-800 text-zinc-300 hover:text-white"
            title="Write 0x90 NOP"
          >
            NOP (90)
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-400 tabular-nums">
          <span>U8: {inspector.u8}</span>
          <span>U16LE: {inspector.u16}</span>
          <span>U32LE: {inspector.u32}</span>
          <span>Bin: {inspector.bin}</span>
          <span>ASCII: {inspector.ascii}</span>
        </div>
      </div>

      {statusMsg && (
        <div className="px-3 py-1.5 bg-zinc-950 border-b border-zinc-800 text-[11px] font-mono-code text-emerald-400">
          {statusMsg}
        </div>
      )}

      {/* Hex Grid */}
      <div className="p-3 overflow-auto max-h-[460px] font-mono-code text-xs space-y-1">
        <div className="flex items-center gap-3 px-1 pb-1.5 border-b border-zinc-900 text-zinc-500 text-[11px]">
          <span className="w-16 shrink-0">OFFSET</span>
          <span className="flex-1">00 01 02 03 04 05 06 07  08 09 0A 0B 0C 0D 0E 0F</span>
          <span className="shrink-0">ASCII</span>
        </div>

        {bytes.length === 0 ? (
          <div className="py-8 text-center text-zinc-500">Empty binary buffer (0 bytes). Click Insert 0x00 to begin.</div>
        ) : (
          Array.from({ length: rowCount }).map((_, rowIdx) => {
            const base = rowIdx * 16;
            const slice = bytes.slice(base, base + 16);
            let ascii = '';
            slice.forEach((b) => {
              ascii += b >= 32 && b <= 126 ? String.fromCharCode(b) : '.';
            });
            return (
              <div key={rowIdx} className="flex items-center gap-3 px-1 py-0.5 rounded hover:bg-zinc-900/40">
                <span className="w-16 text-zinc-500 shrink-0">
                  {base.toString(16).padStart(8, '0').toUpperCase()}
                </span>
                <div className="flex flex-wrap gap-1 flex-1">
                  {Array.from(slice).map((b, col) => {
                    const idx = base + col;
                    const isSel = idx === safeIdx;
                    return (
                      <button
                        key={col}
                        type="button"
                        onClick={() => selectOffset(idx)}
                        className={`px-1 rounded transition-colors ${
                          col === 8 ? 'ml-1.5' : ''
                        } ${
                          isSel
                            ? 'bg-[#FF5A1F] text-white font-semibold'
                            : b === 0
                              ? 'text-zinc-600 hover:bg-zinc-800 hover:text-zinc-200'
                              : 'text-zinc-200 hover:bg-zinc-800'
                        }`}
                      >
                        {b.toString(16).padStart(2, '0').toUpperCase()}
                      </button>
                    );
                  })}
                </div>
                <span className="text-zinc-400 shrink-0 tracking-wider">|{ascii}|</span>
              </div>
            );
          })
        )}
      </div>

      <div className="px-3 py-2 bg-[#0E1117] border-t border-zinc-800/80 flex items-center justify-between text-[11px] font-mono-code text-zinc-400 tabular-nums">
        <span>Total: {bytes.length} bytes</span>
        <span>Selected Byte: 0x{selectedByte.toString(16).padStart(2, '0').toUpperCase()}</span>
      </div>
    </div>
  );
};
