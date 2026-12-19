// Real-time Device File System bridge using the File System Access API
// with automatic graceful fallback for restricted iframes / browsers.

interface FsFileHandleLike {
  name: string;
  kind: 'file';
  getFile: () => Promise<File>;
  createWritable: () => Promise<{
    write: (data: BufferSource | Blob | string) => Promise<void>;
    close: () => Promise<void>;
  }>;
}

interface FsDirHandleLike {
  name: string;
  kind: 'directory';
  values: () => AsyncIterable<FsFileHandleLike | FsDirHandleLike>;
}

const liveHandles = new Map<string, FsFileHandleLike>();

export function registerLiveHandle(vfsPath: string, handle: FsFileHandleLike): void {
  liveHandles.set(vfsPath, handle);
}

export function hasLiveHandle(vfsPath: string): boolean {
  return liveHandles.has(vfsPath);
}

export async function writeLiveHandle(
  vfsPath: string,
  bytes: Uint8Array
): Promise<{ synced: boolean; reason?: string }> {
  const handle = liveHandles.get(vfsPath);
  if (!handle) {
    return { synced: false, reason: 'vfs-only' };
  }
  try {
    const writable = await handle.createWritable();
    const copy = new Uint8Array(bytes.length);
    copy.set(bytes);
    await writable.write(copy.buffer);
    await writable.close();
    return { synced: true };
  } catch (err) {
    return { synced: false, reason: (err as Error).message || 'write-blocked' };
  }
}

export interface PickedRealFile {
  name: string;
  relativePath?: string;
  bytes: Uint8Array;
  handle?: FsFileHandleLike;
}

export async function pickRealFilesNative(): Promise<PickedRealFile[] | null> {
  const win = window as unknown as {
    showOpenFilePicker?: (opts?: { multiple?: boolean }) => Promise<FsFileHandleLike[]>;
  };
  if (typeof win.showOpenFilePicker !== 'function') return null;

  try {
    const handles = await win.showOpenFilePicker({ multiple: true });
    const out: PickedRealFile[] = [];
    for (const handle of handles) {
      const file = await handle.getFile();
      const buf = new Uint8Array(await file.arrayBuffer());
      out.push({ name: file.name, bytes: buf, handle });
    }
    return out;
  } catch (err) {
    const name = (err as Error).name;
    if (name === 'AbortError') return [];
    // SecurityError inside cross-origin iframe -> signal caller to use <input type="file">
    return null;
  }
}

export async function pickRealDirectoryNative(): Promise<{
  rootName: string;
  files: PickedRealFile[];
} | null> {
  const win = window as unknown as {
    showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FsDirHandleLike>;
  };
  if (typeof win.showDirectoryPicker !== 'function') return null;

  try {
    const dirHandle = await win.showDirectoryPicker({ mode: 'readwrite' });
    const files: PickedRealFile[] = [];

    const walk = async (dir: FsDirHandleLike, prefix: string, depth: number) => {
      if (depth > 3 || files.length >= 60) return;
      for await (const entry of dir.values()) {
        if (files.length >= 60) break;
        if (entry.kind === 'file') {
          const f = await entry.getFile();
          // Skip huge media files > 8 MB in browser memory
          if (f.size <= 8 * 1024 * 1024) {
            const buf = new Uint8Array(await f.arrayBuffer());
            files.push({
              name: entry.name,
              relativePath: prefix ? `${prefix}/${entry.name}` : entry.name,
              bytes: buf,
              handle: entry,
            });
          }
        } else if (entry.kind === 'directory') {
          await walk(entry, prefix ? `${prefix}/${entry.name}` : entry.name, depth + 1);
        }
      }
    };

    await walk(dirHandle, '', 0);
    return { rootName: dirHandle.name, files };
  } catch (err) {
    const name = (err as Error).name;
    if (name === 'AbortError') return { rootName: '', files: [] };
    return null;
  }
}
