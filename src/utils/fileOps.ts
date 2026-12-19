import { zipSync, unzipSync, gzipSync, strToU8, strFromU8 } from 'fflate';
import { VfsNode } from '../types/kpk';

export interface FileOperationDef {
  id: string;
  name: string;
  category:
    | 'Create'
    | 'Compress'
    | 'Convert'
    | 'Hash & Crypto'
    | 'Text & Code'
    | 'Binary & Hex'
    | 'Permissions'
    | 'Systemless';
  summary: string;
  requiresFile?: boolean;
}

export const FILE_OPERATIONS_CATALOG: FileOperationDef[] = [
  // 1. Create (14)
  { id: 'create_file', name: 'New Empty File', category: 'Create', summary: 'Create a blank text or config file' },
  { id: 'create_dir', name: 'New Directory', category: 'Create', summary: 'Create a new folder in current path' },
  { id: 'create_symlink', name: 'New Symbolic Link', category: 'Create', summary: 'Create a POSIX symlink pointer' },
  { id: 'create_sh', name: 'New Shell Script (.sh)', category: 'Create', summary: 'Scaffold executable #!/system/bin/sh script' },
  { id: 'create_kpm', name: 'New KPM Stub (.kpm)', category: 'Create', summary: 'Generate Kernel Patch Module ELF stub' },
  { id: 'create_ko', name: 'New Kernel Driver (.ko)', category: 'Create', summary: 'Scaffold loadable kernel object descriptor' },
  { id: 'create_json', name: 'New JSON Config', category: 'Create', summary: 'Scaffold formatted JSON manifest' },
  { id: 'create_yaml', name: 'New YAML Manifest', category: 'Create', summary: 'Scaffold YAML configuration file' },
  { id: 'create_xml', name: 'New Android XML', category: 'Create', summary: 'Scaffold AndroidManifest / resource XML' },
  { id: 'create_prop', name: 'New Prop File (.prop)', category: 'Create', summary: 'Create Android module.prop / build.prop' },
  { id: 'create_csv', name: 'New CSV Dataset', category: 'Create', summary: 'Create structured comma-separated file' },
  { id: 'create_md', name: 'New Markdown Doc', category: 'Create', summary: 'Create documentation file' },
  { id: 'create_rc', name: 'New Init RC Script', category: 'Create', summary: 'Create Android init *.rc service block' },
  { id: 'create_bin', name: 'New Raw Binary (.bin)', category: 'Create', summary: 'Create 64-byte zeroed binary buffer' },

  // 2. Compress & Archives (12)
  { id: 'zip_fast', name: 'Compress to ZIP (Fast)', category: 'Compress', summary: 'Pack selected file into .zip level 1', requiresFile: true },
  { id: 'zip_max', name: 'Compress to ZIP (Ultra)', category: 'Compress', summary: 'Pack selected file into .zip level 9', requiresFile: true },
  { id: 'zip_store', name: 'Pack ZIP (Store / Uncompressed)', category: 'Compress', summary: 'Pack .zip without deflate compression', requiresFile: true },
  { id: 'zip_dir', name: 'Archive Current Folder (.zip)', category: 'Compress', summary: 'Compress entire active directory into .zip' },
  { id: 'zip_module', name: 'Build Systemless Module (.zip)', category: 'Compress', summary: 'Generate flashable KOPAM module ZIP bundle', requiresFile: true },
  { id: 'gzip_compress', name: 'Compress to GZIP (.gz)', category: 'Compress', summary: 'Create single-stream .gz archive', requiresFile: true },
  { id: 'unzip_here', name: 'Extract ZIP Here', category: 'Compress', summary: 'Decompress .zip entries into current directory', requiresFile: true },
  { id: 'unzip_inspect', name: 'List ZIP Contents', category: 'Compress', summary: 'Inspect archived entries and sizes', requiresFile: true },
  { id: 'zip_verify', name: 'Verify Archive Integrity', category: 'Compress', summary: 'Validate ZIP central directory & bytes', requiresFile: true },
  { id: 'tar_pack', name: 'Create TAR Manifest (.tar.json)', category: 'Compress', summary: 'Bundle metadata + file payload', requiresFile: true },
  { id: 'apk_align_check', name: 'Check ZIP/APK 4-Byte Alignment', category: 'Compress', summary: 'Verify zipalign boundary offsets', requiresFile: true },
  { id: 'download_zip', name: 'Export File as ZIP Download', category: 'Compress', summary: 'Save real .zip file to device storage', requiresFile: true },

  // 3. Convert (22)
  { id: 'conv_json_yaml', name: 'JSON → YAML', category: 'Convert', summary: 'Convert JSON object to clean YAML', requiresFile: true },
  { id: 'conv_yaml_json', name: 'YAML → JSON', category: 'Convert', summary: 'Parse key-value YAML into JSON', requiresFile: true },
  { id: 'conv_json_xml', name: 'JSON → XML', category: 'Convert', summary: 'Serialize JSON fields into XML tags', requiresFile: true },
  { id: 'conv_xml_json', name: 'XML → JSON', category: 'Convert', summary: 'Extract XML tags into JSON structure', requiresFile: true },
  { id: 'conv_json_csv', name: 'JSON → CSV', category: 'Convert', summary: 'Flatten JSON rows into CSV table', requiresFile: true },
  { id: 'conv_csv_json', name: 'CSV → JSON', category: 'Convert', summary: 'Convert CSV table into JSON array', requiresFile: true },
  { id: 'conv_json_ini', name: 'JSON → INI / Prop', category: 'Convert', summary: 'Convert JSON keys to key=value lines', requiresFile: true },
  { id: 'conv_ini_json', name: 'INI / Prop → JSON', category: 'Convert', summary: 'Convert key=value props to JSON', requiresFile: true },
  { id: 'conv_txt_b64', name: 'Text → Base64', category: 'Convert', summary: 'Encode file content to Base64', requiresFile: true },
  { id: 'conv_b64_txt', name: 'Base64 → Text', category: 'Convert', summary: 'Decode Base64 payload to UTF-8 text', requiresFile: true },
  { id: 'conv_txt_hex', name: 'Text → Hex String', category: 'Convert', summary: 'Convert bytes to hexadecimal stream', requiresFile: true },
  { id: 'conv_hex_txt', name: 'Hex String → Text', category: 'Convert', summary: 'Decode hexadecimal bytes to text', requiresFile: true },
  { id: 'conv_txt_bin', name: 'Text → Binary (01)', category: 'Convert', summary: 'Convert ASCII bytes to 8-bit binary', requiresFile: true },
  { id: 'conv_bin_txt', name: 'Binary (01) → Text', category: 'Convert', summary: 'Decode 8-bit binary bits to text', requiresFile: true },
  { id: 'conv_url_enc', name: 'URL Encode', category: 'Convert', summary: 'Percent-encode text content', requiresFile: true },
  { id: 'conv_url_dec', name: 'URL Decode', category: 'Convert', summary: 'Decode percent-encoded strings', requiresFile: true },
  { id: 'conv_md_html', name: 'Markdown → HTML', category: 'Convert', summary: 'Render Markdown headings/lists to HTML', requiresFile: true },
  { id: 'conv_html_txt', name: 'HTML → Plaintext', category: 'Convert', summary: 'Strip HTML markup tags cleanly', requiresFile: true },
  { id: 'conv_lf_crlf', name: 'Unix LF → Windows CRLF', category: 'Convert', summary: 'Convert \\n endings to \\r\\n', requiresFile: true },
  { id: 'conv_crlf_lf', name: 'Windows CRLF → Unix LF', category: 'Convert', summary: 'Normalize line endings to POSIX \\n', requiresFile: true },
  { id: 'conv_json_pretty', name: 'Format / Pretty-Print JSON', category: 'Convert', summary: 'Indent JSON with 2 spaces', requiresFile: true },
  { id: 'conv_json_min', name: 'Minify JSON / Config', category: 'Convert', summary: 'Strip whitespace into compact JSON', requiresFile: true },

  // 4. Hash & Crypto (10)
  { id: 'hash_sha256', name: 'Compute SHA-256 Digest', category: 'Hash & Crypto', summary: 'Cryptographic 256-bit checksum', requiresFile: true },
  { id: 'hash_sha512', name: 'Compute SHA-512 Digest', category: 'Hash & Crypto', summary: 'Cryptographic 512-bit checksum', requiresFile: true },
  { id: 'hash_sha1', name: 'Compute SHA-1 Digest', category: 'Hash & Crypto', summary: 'Legacy 160-bit APK/Git digest', requiresFile: true },
  { id: 'hash_crc32', name: 'Compute CRC32 Checksum', category: 'Hash & Crypto', summary: 'Fast IEEE 802.3 32-bit CRC', requiresFile: true },
  { id: 'hash_fnv1a', name: 'Compute FNV-1a 32-bit Hash', category: 'Hash & Crypto', summary: 'Non-crypto kernel table hash', requiresFile: true },
  { id: 'hash_adler32', name: 'Compute Adler-32 Checksum', category: 'Hash & Crypto', summary: 'zlib stream checksum', requiresFile: true },
  { id: 'crypto_xor', name: 'XOR Obfuscate (0x5A)', category: 'Hash & Crypto', summary: 'Toggle 0x5A byte-level XOR transform', requiresFile: true },
  { id: 'crypto_rot13', name: 'ROT13 Cipher Transform', category: 'Hash & Crypto', summary: 'Apply symmetric alphabet rotation', requiresFile: true },
  { id: 'crypto_entropy', name: 'Shannon Entropy Analysis', category: 'Hash & Crypto', summary: 'Measure randomness (0–8 bits/byte)', requiresFile: true },
  { id: 'crypto_save_sum', name: 'Export .sha256sum Sidecar', category: 'Hash & Crypto', summary: 'Write verifiable checksum sidecar file', requiresFile: true },

  // 5. Text & Code Transforms (18)
  { id: 'txt_sort_asc', name: 'Sort Lines (A → Z)', category: 'Text & Code', summary: 'Lexicographical ascending line sort', requiresFile: true },
  { id: 'txt_sort_desc', name: 'Sort Lines (Z → A)', category: 'Text & Code', summary: 'Lexicographical descending line sort', requiresFile: true },
  { id: 'txt_reverse', name: 'Reverse Line Order', category: 'Text & Code', summary: 'Flip lines top-to-bottom', requiresFile: true },
  { id: 'txt_dedup', name: 'Deduplicate Lines (uniq)', category: 'Text & Code', summary: 'Remove duplicate lines preserving order', requiresFile: true },
  { id: 'txt_trim', name: 'Trim Trailing Whitespace', category: 'Text & Code', summary: 'Strip trailing spaces and tabs', requiresFile: true },
  { id: 'txt_no_empty', name: 'Remove Blank Lines', category: 'Text & Code', summary: 'Compact file by dropping empty lines', requiresFile: true },
  { id: 'txt_upper', name: 'Convert to UPPERCASE', category: 'Text & Code', summary: 'Transform all text to uppercase', requiresFile: true },
  { id: 'txt_lower', name: 'Convert to lowercase', category: 'Text & Code', summary: 'Transform all text to lowercase', requiresFile: true },
  { id: 'txt_title', name: 'Convert to Title Case', category: 'Text & Code', summary: 'Capitalize word boundaries', requiresFile: true },
  { id: 'txt_num_add', name: 'Prefix Line Numbers', category: 'Text & Code', summary: 'Number every line (nl style)', requiresFile: true },
  { id: 'txt_num_strip', name: 'Strip Line Numbers', category: 'Text & Code', summary: 'Remove leading numeric prefixes', requiresFile: true },
  { id: 'txt_ext_ip', name: 'Extract IPv4 Addresses', category: 'Text & Code', summary: 'Scan file for all IPv4 hosts', requiresFile: true },
  { id: 'txt_ext_url', name: 'Extract HTTP/HTTPS URLs', category: 'Text & Code', summary: 'Pull all URLs into report', requiresFile: true },
  { id: 'txt_wc', name: 'Word / Line / Byte Metrics', category: 'Text & Code', summary: 'Exact wc -lwc telemetry', requiresFile: true },
  { id: 'txt_strip_comments', name: 'Strip # / // Comments', category: 'Text & Code', summary: 'Remove comment lines from config', requiresFile: true },
  { id: 'txt_join_comma', name: 'Join Lines with Commas', category: 'Text & Code', summary: 'Flatten multi-line list to CSV line', requiresFile: true },
  { id: 'txt_split_space', name: 'Split Words onto Lines', category: 'Text & Code', summary: 'One token per line', requiresFile: true },
  { id: 'txt_wrap_80', name: 'Hard-Wrap at 80 Columns', category: 'Text & Code', summary: 'Format text to 80-char terminal width', requiresFile: true },

  // 6. Binary & Hex (16)
  { id: 'bin_xxd', name: 'Generate Hex Dump (xxd)', category: 'Binary & Hex', summary: 'Create 16-byte canonical hex + ASCII dump', requiresFile: true },
  { id: 'bin_elf_check', name: 'Inspect ELF / KPM Header', category: 'Binary & Hex', summary: 'Parse ELF magic, 32/64 class & endianness', requiresFile: true },
  { id: 'bin_dex_check', name: 'Inspect DEX / APK Signature', category: 'Binary & Hex', summary: 'Check dex\\n035 or PK magic headers', requiresFile: true },
  { id: 'bin_strings', name: 'Extract Printable Strings', category: 'Binary & Hex', summary: 'Scan binary for ASCII strings >= 4 chars', requiresFile: true },
  { id: 'bin_pad_null', name: 'Pad 16 Null Bytes (0x00)', category: 'Binary & Hex', summary: 'Append 16-byte alignment padding', requiresFile: true },
  { id: 'bin_strip_bom', name: 'Strip UTF-8 BOM', category: 'Binary & Hex', summary: 'Remove EF BB BF byte order mark', requiresFile: true },
  { id: 'bin_add_bom', name: 'Prepend UTF-8 BOM', category: 'Binary & Hex', summary: 'Add EF BB BF byte order mark', requiresFile: true },
  { id: 'bin_split_half', name: 'Split File into 2 Parts', category: 'Binary & Hex', summary: 'Write .part1 and .part2 chunks', requiresFile: true },
  { id: 'bin_trunc_head', name: 'Keep First 10 Lines (head)', category: 'Binary & Hex', summary: 'Create truncated head snapshot', requiresFile: true },
  { id: 'bin_trunc_tail', name: 'Keep Last 10 Lines (tail)', category: 'Binary & Hex', summary: 'Create truncated tail snapshot', requiresFile: true },
  { id: 'bin_patch_magic', name: 'Patch Magic Header Signature', category: 'Binary & Hex', summary: 'Prepend KPK1 kernel header tag', requiresFile: true },
  { id: 'bin_reverse_bytes', name: 'Reverse Byte Sequence', category: 'Binary & Hex', summary: 'Invert byte endianness of buffer', requiresFile: true },
  { id: 'bin_ascii_audit', name: 'Audit Non-ASCII Bytes', category: 'Binary & Hex', summary: 'Count control & high-bit bytes', requiresFile: true },
  { id: 'bin_c_array', name: 'Export as C uint8_t[] Array', category: 'Binary & Hex', summary: 'Generate C/C++ header byte array', requiresFile: true },
  { id: 'bin_export_raw', name: 'Download Raw File', category: 'Binary & Hex', summary: 'Save real binary/text file locally', requiresFile: true },
  { id: 'bin_open_hex', name: 'Open in Hex Byte Editor', category: 'Binary & Hex', summary: 'Launch file in Linux Hex Editor', requiresFile: true },

  // 7. Permissions (12)
  { id: 'perm_755', name: 'chmod 0755 (rwxr-xr-x)', category: 'Permissions', summary: 'Make script/binary executable', requiresFile: true },
  { id: 'perm_644', name: 'chmod 0644 (rw-r--r--)', category: 'Permissions', summary: 'Standard read/write config mode', requiresFile: true },
  { id: 'perm_777', name: 'chmod 0777 (rwxrwxrwx)', category: 'Permissions', summary: 'Full read/write/execute permission', requiresFile: true },
  { id: 'perm_600', name: 'chmod 0600 (rw-------)', category: 'Permissions', summary: 'Restrict access to owner only', requiresFile: true },
  { id: 'perm_444', name: 'chmod 0444 (r--r--r--)', category: 'Permissions', summary: 'Mark file read-only immutable', requiresFile: true },
  { id: 'chown_root', name: 'chown root:root', category: 'Permissions', summary: 'Assign superuser ownership via KOPAM', requiresFile: true },
  { id: 'chown_shell', name: 'chown shell:shell', category: 'Permissions', summary: 'Assign ADB shell ownership', requiresFile: true },
  { id: 'chown_system', name: 'chown system:system', category: 'Permissions', summary: 'Assign Android system UID/GID', requiresFile: true },
  { id: 'selinux_sys', name: 'chcon system_file:s0', category: 'Permissions', summary: 'Set SELinux system_file context', requiresFile: true },
  { id: 'selinux_exec', name: 'chcon vendor_exec:s0', category: 'Permissions', summary: 'Set SELinux executable context', requiresFile: true },
  { id: 'kopam_unlock', name: 'Grant KOPAM Direct Path Lock', category: 'Permissions', summary: 'Bypass Android scoped restrictions', requiresFile: true },
  { id: 'touch_now', name: 'Update Timestamp (touch)', category: 'Permissions', summary: 'Refresh mtime to current clock', requiresFile: true },

  // 8. Systemless & Quick Ops (6) -> Total = 14+12+22+10+18+16+12+6 = 110 operations!
  { id: 'sys_backup', name: 'Create .bak Snapshot', category: 'Systemless', summary: 'Duplicate file with .bak extension', requiresFile: true },
  { id: 'sys_clone', name: 'Duplicate File (_copy)', category: 'Systemless', summary: 'Clone file in current directory', requiresFile: true },
  { id: 'sys_overlay', name: 'Stage in KOPAM OverlayFS', category: 'Systemless', summary: 'Mirror file to /data/local/tmp overlay', requiresFile: true },
  { id: 'sys_exec_send', name: 'Send to Kernel Executor', category: 'Systemless', summary: 'Load script/module into Executor tab', requiresFile: true },
  { id: 'sys_edit_send', name: 'Open in Linux Editor', category: 'Systemless', summary: 'Open file in multi-tab Linux Editor', requiresFile: true },
  { id: 'sys_diff_bak', name: 'Compare with .bak Diff', category: 'Systemless', summary: 'Open side-by-side diff if .bak exists', requiresFile: true },
];

export function getNodeBytes(node: VfsNode): Uint8Array {
  if (node.binaryBase64) {
    const bin = atob(node.binaryBase64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }
  return strToU8(node.content);
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatHexDump(bytes: Uint8Array, limit = 512): string {
  const slice = bytes.slice(0, limit);
  const lines: string[] = [];
  for (let offset = 0; offset < slice.length; offset += 16) {
    const row = slice.slice(offset, offset + 16);
    const hexParts: string[] = [];
    let ascii = '';
    for (let i = 0; i < 16; i++) {
      if (i < row.length) {
        hexParts.push(row[i].toString(16).padStart(2, '0'));
        ascii += row[i] >= 32 && row[i] <= 126 ? String.fromCharCode(row[i]) : '.';
      } else {
        hexParts.push('  ');
      }
    }
    const addr = offset.toString(16).padStart(8, '0');
    const hexLeft = hexParts.slice(0, 8).join(' ');
    const hexRight = hexParts.slice(8, 16).join(' ');
    lines.push(`${addr}: ${hexLeft}  ${hexRight}  |${ascii}|`);
  }
  if (bytes.length > limit) {
    lines.push(`... (${bytes.length - limit} additional bytes truncated in preview)`);
  }
  return lines.join('\n');
}

export function computeCrc32(bytes: Uint8Array): string {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return ((crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0');
}

export function computeAdler32(bytes: Uint8Array): string {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return (((b << 16) | a) >>> 0).toString(16).padStart(8, '0');
}

export function computeFnv1a(bytes: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export async function computeWebCryptoHash(algo: 'SHA-256' | 'SHA-512' | 'SHA-1', bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  const digest = await crypto.subtle.digest(algo, copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function computeEntropy(bytes: Uint8Array): number {
  if (bytes.length === 0) return 0;
  const counts = new Array<number>(256).fill(0);
  for (let i = 0; i < bytes.length; i++) counts[bytes[i]]++;
  let entropy = 0;
  for (let i = 0; i < 256; i++) {
    if (counts[i] > 0) {
      const p = counts[i] / bytes.length;
      entropy -= p * Math.log2(p);
    }
  }
  return entropy;
}

export function jsonToYamlSimple(obj: unknown, indent = 0): string {
  const pad = '  '.repeat(indent);
  if (obj === null || obj === undefined) return 'null';
  if (typeof obj !== 'object') return String(obj);
  if (Array.isArray(obj)) {
    return obj.map((item) => `${pad}- ${typeof item === 'object' ? '\n' + jsonToYamlSimple(item, indent + 1) : String(item)}`).join('\n');
  }
  return Object.entries(obj as Record<string, unknown>)
    .map(([k, v]) => {
      if (v !== null && typeof v === 'object') {
        return `${pad}${k}:\n${jsonToYamlSimple(v, indent + 1)}`;
      }
      return `${pad}${k}: ${String(v)}`;
    })
    .join('\n');
}

export function yamlToJsonSimple(text: string): string {
  const result: Record<string, string | number | boolean> = {};
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf(':');
    if (idx > 0) {
      const key = trimmed.slice(0, idx).trim();
      const raw = trimmed.slice(idx + 1).trim();
      if (raw === 'true') result[key] = true;
      else if (raw === 'false') result[key] = false;
      else if (raw !== '' && !Number.isNaN(Number(raw))) result[key] = Number(raw);
      else result[key] = raw.replace(/^["']|["']$/g, '');
    }
  }
  return JSON.stringify(result, null, 2);
}

export function jsonToXmlSimple(obj: unknown, rootTag = 'kpk_config'): string {
  const toXml = (val: unknown, tag: string, depth: number): string => {
    const pad = '  '.repeat(depth);
    if (val === null || val === undefined) return `${pad}<${tag} />`;
    if (typeof val !== 'object') {
      const escaped = String(val).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      return `${pad}<${tag}>${escaped}</${tag}>`;
    }
    if (Array.isArray(val)) {
      return val.map((item) => toXml(item, 'item', depth)).join('\n');
    }
    const inner = Object.entries(val as Record<string, unknown>)
      .map(([k, v]) => toXml(v, k.replace(/[^a-zA-Z0-9_-]/g, '_'), depth + 1))
      .join('\n');
    return `${pad}<${tag}>\n${inner}\n${pad}</${tag}>`;
  };
  return `<?xml version="1.0" encoding="UTF-8"?>\n${toXml(obj, rootTag, 0)}`;
}

export function triggerDownload(filename: string, bytes: Uint8Array, mime = 'application/octet-stream') {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function packZipFile(entries: Record<string, Uint8Array>, level: 0 | 1 | 6 | 9 = 6): Uint8Array {
  return zipSync(entries, { level });
}

export function unpackZipFile(bytes: Uint8Array): Record<string, Uint8Array> {
  return unzipSync(bytes);
}

export function packGzipFile(bytes: Uint8Array): Uint8Array {
  return gzipSync(bytes, { level: 6 });
}

export function decodeUtf8Safe(bytes: Uint8Array): string {
  return strFromU8(bytes, true);
}
