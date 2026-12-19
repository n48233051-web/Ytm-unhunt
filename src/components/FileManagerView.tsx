import React, { useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeftRight,
  ChevronRight,
  Copy,
  Download,
  FileCode2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Lock,
  MoreHorizontal,
  Play,
  Plus,
  Search,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { PermissionState, VfsNode } from '../types/kpk';
import {
  FILE_OPERATIONS_CATALOG,
  FileOperationDef,
  bytesToBase64,
  computeAdler32,
  computeCrc32,
  computeEntropy,
  computeFnv1a,
  computeWebCryptoHash,
  decodeUtf8Safe,
  formatBytes,
  formatHexDump,
  getNodeBytes,
  jsonToXmlSimple,
  jsonToYamlSimple,
  packGzipFile,
  packZipFile,
  triggerDownload,
  unpackZipFile,
  yamlToJsonSimple,
} from '../utils/fileOps';
import {
  pickRealDirectoryNative,
  pickRealFilesNative,
  registerLiveHandle,
  writeLiveHandle,
} from '../utils/realDeviceFs';
import { ApkZipModifierModal } from './ApkZipModifierModal';
import { strToU8 } from 'fflate';

interface FileManagerViewProps {
  nodes: VfsNode[];
  permissions: PermissionState;
  onUpdateNodes: (nodes: VfsNode[]) => void;
  onOpenInEditor: (node: VfsNode, mode?: 'code' | 'text' | 'hex' | 'diff') => void;
  onSendToExecutor: (node: VfsNode) => void;
  onGrantKopam: () => void;
  onAudit: (action: string, target: string, outcome: 'ALLOWED' | 'BLOCKED' | 'SYSTEMLESS') => void;
}

const CATEGORIES = [
  'All',
  'Create',
  'Compress',
  'Convert',
  'Hash & Crypto',
  'Text & Code',
  'Binary & Hex',
  'Permissions',
  'Systemless',
] as const;

export const FileManagerView: React.FC<FileManagerViewProps> = ({
  nodes,
  permissions,
  onUpdateNodes,
  onOpenInEditor,
  onSendToExecutor,
  onGrantKopam,
  onAudit,
}) => {
  const [paneAPath, setPaneAPath] = useState('/storage/emulated/0/KPK_Workspace');
  const [paneBPath, setPaneBPath] = useState('/etc');
  const [activePane, setActivePane] = useState<'A' | 'B'>('A');
  const [selectedPath, setSelectedPath] = useState<string | null>(
    '/storage/emulated/0/KPK_Workspace/payload_config.json'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [opsOpen, setOpsOpen] = useState(false);
  const [opsSearch, setOpsSearch] = useState('');
  const [opsCategory, setOpsCategory] = useState<(typeof CATEGORIES)[number]>('All');
  const [outputModal, setOutputModal] = useState<{ title: string; body: string } | null>(null);
  const [newModal, setNewModal] = useState<{ kind: 'file' | 'dir'; name: string; content: string } | null>(null);
  const [apkModifierNode, setApkModifierNode] = useState<VfsNode | null | undefined>(undefined);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const uploadRef = useRef<HTMLInputElement>(null);

  const currentPath = activePane === 'A' ? paneAPath : paneBPath;
  const setCurrentPath = (p: string) => {
    if (activePane === 'A') setPaneAPath(p);
    else setPaneBPath(p);
  };

  const selectedNode = useMemo(
    () => nodes.find((n) => n.path === selectedPath) ?? null,
    [nodes, selectedPath]
  );

  const hasAccess = (node: VfsNode) => {
    if (node.protection === 'standard') return true;
    return permissions.kopamGranted || permissions.rootDetected || permissions.shizukuActive;
  };

  const getChildren = (dirPath: string) => {
    const q = searchQuery.trim().toLowerCase();
    return nodes
      .filter((n) => n.parentPath === dirPath)
      .filter((n) => (!q ? true : n.name.toLowerCase().includes(q)))
      .sort((a, b) => {
        if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
  };

  const navigateUp = (dirPath: string, setDir: (p: string) => void) => {
    if (dirPath === '/') return;
    const idx = dirPath.lastIndexOf('/');
    setDir(idx <= 0 ? '/' : dirPath.slice(0, idx));
  };

  const notify = (msg: string) => {
    setStatusNote(msg);
    setTimeout(() => setStatusNote((prev) => (prev === msg ? null : prev)), 3500);
  };

  const upsertFile = (
    parentDir: string,
    name: string,
    content: string,
    binaryBase64?: string,
    permissionsStr = '0644'
  ): VfsNode => {
    const fullPath = `${parentDir === '/' ? '' : parentDir}/${name}`;
    const bytesLen = binaryBase64 ? Math.floor((binaryBase64.length * 3) / 4) : content.length;
    const parentNode = nodes.find((n) => n.path === parentDir);
    const node: VfsNode = {
      path: fullPath,
      name,
      parentPath: parentDir,
      type: 'file',
      content,
      binaryBase64,
      size: bytesLen,
      permissions: permissionsStr,
      owner: permissions.rootDetected ? 'root' : 'u0_a241',
      group: 'shell',
      selinuxContext: parentNode?.selinuxContext ?? 'u:object_r:shell_data_file:s0',
      protection: parentNode?.protection === 'readonly' ? 'kopam' : parentNode?.protection ?? 'standard',
      modifiedAt: Date.now(),
    };
    const next = nodes.filter((n) => n.path !== fullPath);
    next.push(node);
    onUpdateNodes(next);
    setSelectedPath(fullPath);
    return node;
  };

  const handleUploadRealFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    let next = [...nodes];
    for (const file of files) {
      const buf = new Uint8Array(await file.arrayBuffer());
      const isText = /\.(txt|json|sh|rc|prop|xml|yaml|yml|ini|conf|md|csv|log|hosts)$/i.test(file.name);
      const content = isText ? decodeUtf8Safe(buf) : `[Binary File: ${file.name} (${formatBytes(buf.length)})]`;
      const b64 = isText ? undefined : bytesToBase64(buf);
      const fullPath = `${currentPath === '/' ? '' : currentPath}/${file.name}`;
      next = next.filter((n) => n.path !== fullPath);
      next.push({
        path: fullPath,
        name: file.name,
        parentPath: currentPath,
        type: 'file',
        content,
        binaryBase64: b64,
        size: buf.length,
        permissions: '0644',
        owner: permissions.rootDetected ? 'root' : 'u0_a241',
        group: 'shell',
        selinuxContext: 'u:object_r:shell_data_file:s0',
        protection: 'standard',
        modifiedAt: Date.now(),
      });
      setSelectedPath(fullPath);
      onAudit('IMPORT_FILE', fullPath, 'ALLOWED');
    }
    onUpdateNodes(next);
    notify(`Imported ${files.length} phone file(s) into ${currentPath}`);
    e.target.value = '';
  };

  const handleOpenPhoneLive = async () => {
    const dirResult = await pickRealDirectoryNative();
    if (dirResult && dirResult.files.length > 0) {
      const mountBase = `${currentPath === '/' ? '' : currentPath}/${dirResult.rootName}`;
      let next = nodes.filter((n) => n.path !== mountBase && !n.path.startsWith(`${mountBase}/`));
      next.push({
        path: mountBase,
        name: dirResult.rootName,
        parentPath: currentPath,
        type: 'dir',
        content: '',
        size: 4096,
        permissions: '0755',
        owner: 'u0_a241',
        group: 'media_rw',
        selinuxContext: 'u:object_r:fuse:s0',
        protection: 'standard',
        modifiedAt: Date.now(),
      });
      for (const f of dirResult.files) {
        const rel = f.relativePath || f.name;
        const fullPath = `${mountBase}/${rel}`;
        const parent = fullPath.slice(0, fullPath.lastIndexOf('/'));
        if (f.handle) registerLiveHandle(fullPath, f.handle);
        const isText = /\.(txt|json|sh|rc|prop|xml|yaml|yml|ini|conf|md|csv|log|hosts)$/i.test(f.name);
        next.push({
          path: fullPath,
          name: f.name,
          parentPath: parent,
          type: 'file',
          content: isText ? decodeUtf8Safe(f.bytes) : `[Binary: ${f.name} (${formatBytes(f.bytes.length)})]`,
          binaryBase64: isText ? undefined : bytesToBase64(f.bytes),
          size: f.bytes.length,
          permissions: '0644',
          owner: 'u0_a241',
          group: 'media_rw',
          selinuxContext: 'u:object_r:fuse:s0',
          protection: 'standard',
          modifiedAt: Date.now(),
        });
      }
      onUpdateNodes(next);
      setCurrentPath(mountBase);
      notify(`Mounted live phone folder ${dirResult.rootName} (${dirResult.files.length} files)`);
      return;
    }

    const picked = await pickRealFilesNative();
    if (picked === null) {
      uploadRef.current?.click();
      return;
    }
    if (picked.length > 0) {
      let next = [...nodes];
      for (const f of picked) {
        const fullPath = `${currentPath === '/' ? '' : currentPath}/${f.name}`;
        if (f.handle) registerLiveHandle(fullPath, f.handle);
        const isText = /\.(txt|json|sh|rc|prop|xml|yaml|yml|ini|conf|md|csv|log|hosts)$/i.test(f.name);
        next = next.filter((n) => n.path !== fullPath);
        next.push({
          path: fullPath,
          name: f.name,
          parentPath: currentPath,
          type: 'file',
          content: isText ? decodeUtf8Safe(f.bytes) : `[Binary: ${f.name} (${formatBytes(f.bytes.length)})]`,
          binaryBase64: isText ? undefined : bytesToBase64(f.bytes),
          size: f.bytes.length,
          permissions: '0644',
          owner: 'u0_a241',
          group: 'media_rw',
          selinuxContext: 'u:object_r:fuse:s0',
          protection: 'standard',
          modifiedAt: Date.now(),
        });
        setSelectedPath(fullPath);
      }
      onUpdateNodes(next);
      notify(`Linked ${picked.length} phone file(s) for real-time editing`);
    }
  };

  const handleDeleteNode = (node: VfsNode) => {
    if (!hasAccess(node)) {
      onAudit('DELETE', node.path, 'BLOCKED');
      notify('KOPAM permission required for protected path');
      return;
    }
    const next = nodes.filter((n) => n.path !== node.path && !n.path.startsWith(`${node.path}/`));
    onUpdateNodes(next);
    if (selectedPath === node.path) setSelectedPath(null);
    onAudit('DELETE', node.path, node.protection === 'readonly' ? 'SYSTEMLESS' : 'ALLOWED');
    notify(`Deleted ${node.name}`);
  };

  const handleCopyBetweenPanes = () => {
    if (!selectedNode || selectedNode.type === 'dir') return;
    const destDir = activePane === 'A' ? paneBPath : paneAPath;
    upsertFile(destDir, selectedNode.name, selectedNode.content, selectedNode.binaryBase64, selectedNode.permissions);
    onAudit('DUAL_PANE_COPY', `${selectedNode.path} -> ${destDir}`, 'ALLOWED');
    notify(`Copied ${selectedNode.name} to ${destDir}`);
  };

  const filteredOps = useMemo(() => {
    const q = opsSearch.trim().toLowerCase();
    return FILE_OPERATIONS_CATALOG.filter((op) => {
      if (opsCategory !== 'All' && op.category !== opsCategory) return false;
      if (q && !op.name.toLowerCase().includes(q) && !op.summary.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [opsSearch, opsCategory]);

  const runOperation = async (op: FileOperationDef) => {
    if (op.requiresFile && (!selectedNode || selectedNode.type !== 'file')) {
      notify('Select a file first to run this operation');
      return;
    }
    const target = selectedNode!;
    const dir = target ? target.parentPath || currentPath : currentPath;

    // 1. Creation ops
    if (op.id.startsWith('create_')) {
      const templates: Record<string, { name: string; content: string; perm?: string }> = {
        create_file: { name: `untitled_${Date.now() % 1000}.txt`, content: '' },
        create_dir: { name: `folder_${Date.now() % 1000}`, content: '' },
        create_symlink: { name: `link_${Date.now() % 1000}`, content: '/system/build.prop' },
        create_sh: {
          name: `payload_${Date.now() % 1000}.sh`,
          content: '#!/system/bin/sh\necho "[KPK] Executed via KOPAM"\n',
          perm: '0755',
        },
        create_kpm: {
          name: `hook_${Date.now() % 1000}.kpm`,
          content: 'KPM_NAME("custom_hook");\nKPM_VERSION("1.0.0");\n',
          perm: '0755',
        },
        create_ko: { name: `driver_${Date.now() % 1000}.ko`, content: 'MODULE_LICENSE("GPL");\n', perm: '0644' },
        create_json: { name: `config_${Date.now() % 1000}.json`, content: '{\n  "kopam": true,\n  "mode": "kernel+"\n}\n' },
        create_yaml: { name: `manifest_${Date.now() % 1000}.yaml`, content: 'app: KPK\nengine: KOPAM\nsystemless: true\n' },
        create_xml: { name: `prefs_${Date.now() % 1000}.xml`, content: '<?xml version="1.0" encoding="utf-8"?>\n<map>\n  <boolean name="kopam" value="true" />\n</map>\n' },
        create_prop: { name: `module_${Date.now() % 1000}.prop`, content: 'id=kpk_mod\nname=KPK Systemless Module\nversion=1.0\n' },
        create_csv: { name: `table_${Date.now() % 1000}.csv`, content: 'key,value,scope\nsched_boost,1,kernel\n' },
        create_md: { name: `notes_${Date.now() % 1000}.md`, content: '# KPK Kernel Notes\n\nSystemless workspace.\n' },
        create_rc: { name: `init.kpk_${Date.now() % 1000}.rc`, content: 'on boot\n    setprop persist.sys.kopam.bridge enabled\n' },
        create_bin: { name: `buffer_${Date.now() % 1000}.bin`, content: '[64-byte raw binary]' },
      };
      if (op.id === 'create_dir') {
        const name = templates.create_dir.name;
        const fullPath = `${currentPath === '/' ? '' : currentPath}/${name}`;
        onUpdateNodes([
          ...nodes,
          {
            path: fullPath,
            name,
            parentPath: currentPath,
            type: 'dir',
            content: '',
            size: 4096,
            permissions: '0755',
            owner: 'u0_a241',
            group: 'shell',
            selinuxContext: 'u:object_r:shell_data_file:s0',
            protection: 'standard',
            modifiedAt: Date.now(),
          },
        ]);
        notify(`Created directory ${name}`);
        setOpsOpen(false);
        return;
      }
      if (op.id === 'create_bin') {
        const zeros = new Uint8Array(64);
        upsertFile(currentPath, templates.create_bin.name, '[Binary 64 bytes]', bytesToBase64(zeros));
        notify(`Created 64-byte binary ${templates.create_bin.name}`);
        setOpsOpen(false);
        return;
      }
      const t = templates[op.id];
      if (t) {
        upsertFile(currentPath, t.name, t.content, undefined, t.perm ?? '0644');
        notify(`Created ${t.name}`);
        setOpsOpen(false);
        return;
      }
    }

    // 2. Compression ops
    if (op.id === 'zip_fast' || op.id === 'zip_max' || op.id === 'zip_store') {
      const level = op.id === 'zip_store' ? 0 : op.id === 'zip_fast' ? 1 : 9;
      const zipped = packZipFile({ [target.name]: getNodeBytes(target) }, level);
      upsertFile(dir, `${target.name}.zip`, `[ZIP Archive: ${target.name}]`, bytesToBase64(zipped));
      notify(`Packed ${target.name}.zip (${formatBytes(zipped.length)})`);
      setOpsOpen(false);
      return;
    }
    if (op.id === 'zip_dir') {
      const dirFiles = nodes.filter((n) => n.parentPath === currentPath && n.type === 'file');
      const entries: Record<string, Uint8Array> = {};
      dirFiles.forEach((f) => {
        entries[f.name] = getNodeBytes(f);
      });
      const zipped = packZipFile(entries, 6);
      const name = `folder_${Date.now() % 1000}.zip`;
      upsertFile(currentPath, name, `[ZIP Folder Archive: ${dirFiles.length} files]`, bytesToBase64(zipped));
      notify(`Archived ${dirFiles.length} files into ${name}`);
      setOpsOpen(false);
      return;
    }
    if (op.id === 'zip_module') {
      const zipped = packZipFile(
        {
          'module.prop': strToU8(`id=kpk_pack\nname=${target.name} Module\nversion=1.0\nauthor=KPK\n`),
          'service.sh': strToU8(`#!/system/bin/sh\n# Auto-generated KOPAM systemless module\n`),
          [target.name]: getNodeBytes(target),
        },
        6
      );
      const out = `${target.name.replace(/\.\w+$/, '')}_module.zip`;
      upsertFile(dir, out, `[KPK Systemless Module ZIP]`, bytesToBase64(zipped));
      notify(`Built systemless module ${out}`);
      setOpsOpen(false);
      return;
    }
    if (op.id === 'gzip_compress') {
      const gz = packGzipFile(getNodeBytes(target));
      upsertFile(dir, `${target.name}.gz`, `[GZIP Stream]`, bytesToBase64(gz));
      notify(`Compressed ${target.name}.gz (${formatBytes(gz.length)})`);
      setOpsOpen(false);
      return;
    }
    if (op.id === 'unzip_here' || op.id === 'unzip_inspect' || op.id === 'zip_verify' || op.id === 'apk_align_check') {
      try {
        const entries = unpackZipFile(getNodeBytes(target));
        const names = Object.keys(entries);
        if (op.id === 'unzip_here') {
          let nextNodes = [...nodes];
          names.forEach((entryName) => {
            const clean = entryName.split('/').pop() || entryName;
            const outPath = `${dir === '/' ? '' : dir}/${clean}`;
            const buf = entries[entryName];
            nextNodes = nextNodes.filter((n) => n.path !== outPath);
            nextNodes.push({
              path: outPath,
              name: clean,
              parentPath: dir,
              type: 'file',
              content: decodeUtf8Safe(buf),
              size: buf.length,
              permissions: '0644',
              owner: 'u0_a241',
              group: 'shell',
              selinuxContext: 'u:object_r:shell_data_file:s0',
              protection: 'standard',
              modifiedAt: Date.now(),
            });
          });
          onUpdateNodes(nextNodes);
          notify(`Extracted ${names.length} entries into ${dir}`);
        } else {
          setOutputModal({
            title: `${op.name}: ${target.name}`,
            body: names
              .map((n) => `${n.padEnd(36)} ${formatBytes(entries[n].length)}  CRC32=${computeCrc32(entries[n])}`)
              .join('\n'),
          });
        }
      } catch {
        notify('Selected file is not a valid ZIP/APK archive');
      }
      setOpsOpen(false);
      return;
    }
    if (op.id === 'tar_pack') {
      const payload = JSON.stringify({ format: 'kpk-tar', entry: target.name, size: target.size, content: target.content }, null, 2);
      upsertFile(dir, `${target.name}.tar.json`, payload);
      notify(`Created ${target.name}.tar.json`);
      setOpsOpen(false);
      return;
    }
    if (op.id === 'download_zip') {
      const zipped = packZipFile({ [target.name]: getNodeBytes(target) }, 6);
      triggerDownload(`${target.name}.zip`, zipped, 'application/zip');
      notify(`Downloaded ${target.name}.zip`);
      setOpsOpen(false);
      return;
    }

    // 3. Format conversions
    if (op.id.startsWith('conv_')) {
      let outText = target.content;
      let ext = 'converted.txt';
      try {
        if (op.id === 'conv_json_yaml') {
          outText = jsonToYamlSimple(JSON.parse(target.content));
          ext = 'yaml';
        } else if (op.id === 'conv_yaml_json') {
          outText = yamlToJsonSimple(target.content);
          ext = 'json';
        } else if (op.id === 'conv_json_xml') {
          outText = jsonToXmlSimple(JSON.parse(target.content));
          ext = 'xml';
        } else if (op.id === 'conv_xml_json') {
          const matches = Array.from(target.content.matchAll(/<(\w+)>([^<]*)<\/\1>/g));
          const obj: Record<string, string> = {};
          matches.forEach((m) => (obj[m[1]] = m[2]));
          outText = JSON.stringify(obj, null, 2);
          ext = 'json';
        } else if (op.id === 'conv_json_csv') {
          const parsed = JSON.parse(target.content);
          const arr = Array.isArray(parsed) ? parsed : [parsed];
          const keys = Object.keys(arr[0] || {});
          outText = [keys.join(','), ...arr.map((row) => keys.map((k) => JSON.stringify(row[k] ?? '')).join(','))].join('\n');
          ext = 'csv';
        } else if (op.id === 'conv_csv_json') {
          const lines = target.content.trim().split(/\r?\n/);
          const headers = lines[0].split(',').map((h) => h.trim());
          const rows = lines.slice(1).map((line) => {
            const vals = line.split(',');
            const rec: Record<string, string> = {};
            headers.forEach((h, i) => (rec[h] = (vals[i] ?? '').trim()));
            return rec;
          });
          outText = JSON.stringify(rows, null, 2);
          ext = 'json';
        } else if (op.id === 'conv_json_ini') {
          const obj = JSON.parse(target.content) as Record<string, unknown>;
          outText = Object.entries(obj)
            .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
            .join('\n');
          ext = 'prop';
        } else if (op.id === 'conv_ini_json') {
          const obj: Record<string, string> = {};
          target.content.split(/\r?\n/).forEach((l) => {
            const t = l.trim();
            if (!t || t.startsWith('#') || t.startsWith('[')) return;
            const eq = t.indexOf('=');
            if (eq > 0) obj[t.slice(0, eq).trim()] = t.slice(eq + 1).trim();
          });
          outText = JSON.stringify(obj, null, 2);
          ext = 'json';
        } else if (op.id === 'conv_txt_b64') {
          outText = bytesToBase64(getNodeBytes(target));
          ext = 'b64.txt';
        } else if (op.id === 'conv_b64_txt') {
          const bin = atob(target.content.trim());
          outText = bin;
          ext = 'decoded.txt';
        } else if (op.id === 'conv_txt_hex') {
          outText = Array.from(getNodeBytes(target))
            .map((b) => b.toString(16).padStart(2, '0'))
            .join(' ');
          ext = 'hex.txt';
        } else if (op.id === 'conv_hex_txt') {
          const hexClean = target.content.replace(/[^0-9a-fA-F]/g, '');
          const bytes = new Uint8Array(hexClean.length / 2);
          for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hexClean.slice(i * 2, i * 2 + 2), 16);
          outText = decodeUtf8Safe(bytes);
          ext = 'txt';
        } else if (op.id === 'conv_txt_bin') {
          outText = Array.from(getNodeBytes(target))
            .map((b) => b.toString(2).padStart(8, '0'))
            .join(' ');
          ext = 'bin.txt';
        } else if (op.id === 'conv_bin_txt') {
          const bits = target.content.trim().split(/\s+/);
          outText = bits.map((b) => String.fromCharCode(parseInt(b, 2))).join('');
          ext = 'txt';
        } else if (op.id === 'conv_url_enc') {
          outText = encodeURIComponent(target.content);
          ext = 'encoded.txt';
        } else if (op.id === 'conv_url_dec') {
          outText = decodeURIComponent(target.content);
          ext = 'decoded.txt';
        } else if (op.id === 'conv_md_html') {
          outText = target.content
            .replace(/^### (.*)$/gm, '<h3>$1</h3>')
            .replace(/^## (.*)$/gm, '<h2>$1</h2>')
            .replace(/^# (.*)$/gm, '<h1>$1</h1>')
            .replace(/\n/g, '<br />\n');
          ext = 'html';
        } else if (op.id === 'conv_html_txt') {
          outText = target.content.replace(/<[^>]+>/g, '');
          ext = 'txt';
        } else if (op.id === 'conv_lf_crlf') {
          outText = target.content.replace(/\r?\n/g, '\r\n');
          ext = 'dos.txt';
        } else if (op.id === 'conv_crlf_lf') {
          outText = target.content.replace(/\r\n/g, '\n');
          ext = 'unix.txt';
        } else if (op.id === 'conv_json_pretty') {
          outText = JSON.stringify(JSON.parse(target.content), null, 2);
          ext = 'pretty.json';
        } else if (op.id === 'conv_json_min') {
          outText = JSON.stringify(JSON.parse(target.content));
          ext = 'min.json';
        }
        const outName = `${target.name.replace(/\.[^.]+$/, '')}.${ext}`;
        upsertFile(dir, outName, outText);
        onAudit('CONVERT', `${target.name} -> ${outName}`, 'ALLOWED');
        notify(`Converted to ${outName}`);
      } catch (err) {
        notify(`Conversion failed: ${(err as Error).message}`);
      }
      setOpsOpen(false);
      return;
    }

    // 4. Hash & Crypto
    if (op.id.startsWith('hash_') || op.id.startsWith('crypto_')) {
      const bytes = getNodeBytes(target);
      if (op.id === 'hash_sha256' || op.id === 'hash_sha512' || op.id === 'hash_sha1') {
        const algo = op.id === 'hash_sha512' ? 'SHA-512' : op.id === 'hash_sha1' ? 'SHA-1' : 'SHA-256';
        const digest = await computeWebCryptoHash(algo, bytes);
        setOutputModal({ title: `${algo} — ${target.name}`, body: `${digest}  ${target.path}` });
      } else if (op.id === 'hash_crc32') {
        setOutputModal({ title: `CRC32 — ${target.name}`, body: `0x${computeCrc32(bytes)}` });
      } else if (op.id === 'hash_fnv1a') {
        setOutputModal({ title: `FNV-1a 32-bit — ${target.name}`, body: `0x${computeFnv1a(bytes)}` });
      } else if (op.id === 'hash_adler32') {
        setOutputModal({ title: `Adler-32 — ${target.name}`, body: `0x${computeAdler32(bytes)}` });
      } else if (op.id === 'crypto_xor') {
        const xored = bytes.map((b) => b ^ 0x5a);
        upsertFile(dir, `${target.name}.xor`, `[XOR 0x5A Transformed Binary]`, bytesToBase64(xored));
        notify(`Created XOR file ${target.name}.xor`);
      } else if (op.id === 'crypto_rot13') {
        const rot = target.content.replace(/[a-zA-Z]/g, (c) =>
          String.fromCharCode((c <= 'Z' ? 90 : 122) >= c.charCodeAt(0) + 13 ? c.charCodeAt(0) + 13 : c.charCodeAt(0) - 13)
        );
        upsertFile(dir, `${target.name}.rot13`, rot);
        notify(`Created ROT13 file ${target.name}.rot13`);
      } else if (op.id === 'crypto_entropy') {
        const ent = computeEntropy(bytes);
        setOutputModal({
          title: `Entropy Analysis — ${target.name}`,
          body: `Shannon Entropy: ${ent.toFixed(4)} bits/byte\nAssessment: ${ent > 7.2 ? 'High (Compressed / Encrypted)' : ent > 4.5 ? 'Moderate (Text / Code)' : 'Low (Structured / Sparse)'}`,
        });
      } else if (op.id === 'crypto_save_sum') {
        const digest = await computeWebCryptoHash('SHA-256', bytes);
        upsertFile(dir, `${target.name}.sha256sum`, `${digest}  ${target.name}\n`);
        notify(`Saved ${target.name}.sha256sum`);
      }
      setOpsOpen(false);
      return;
    }

    // 5. Text & Code Transforms
    if (op.id.startsWith('txt_')) {
      const lines = target.content.split(/\r?\n/);
      let nextText = target.content;
      if (op.id === 'txt_sort_asc') nextText = [...lines].sort().join('\n');
      else if (op.id === 'txt_sort_desc') nextText = [...lines].sort().reverse().join('\n');
      else if (op.id === 'txt_reverse') nextText = [...lines].reverse().join('\n');
      else if (op.id === 'txt_dedup') nextText = Array.from(new Set(lines)).join('\n');
      else if (op.id === 'txt_trim') nextText = lines.map((l) => l.trimEnd()).join('\n');
      else if (op.id === 'txt_no_empty') nextText = lines.filter((l) => l.trim().length > 0).join('\n');
      else if (op.id === 'txt_upper') nextText = target.content.toUpperCase();
      else if (op.id === 'txt_lower') nextText = target.content.toLowerCase();
      else if (op.id === 'txt_title') nextText = target.content.replace(/\b\w/g, (c) => c.toUpperCase());
      else if (op.id === 'txt_num_add') nextText = lines.map((l, i) => `${String(i + 1).padStart(4, ' ')}  ${l}`).join('\n');
      else if (op.id === 'txt_num_strip') nextText = lines.map((l) => l.replace(/^\s*\d+\s+/, '')).join('\n');
      else if (op.id === 'txt_strip_comments') nextText = lines.filter((l) => !l.trim().startsWith('#') && !l.trim().startsWith('//')).join('\n');
      else if (op.id === 'txt_join_comma') nextText = lines.filter(Boolean).join(',');
      else if (op.id === 'txt_split_space') nextText = target.content.split(/\s+/).join('\n');
      else if (op.id === 'txt_wrap_80') nextText = target.content.replace(/(.{1,80})(\s+|$)/g, '$1\n');
      else if (op.id === 'txt_ext_ip') {
        const ips = target.content.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g) ?? [];
        setOutputModal({ title: `IPv4 Addresses in ${target.name}`, body: ips.join('\n') || 'None found' });
        setOpsOpen(false);
        return;
      } else if (op.id === 'txt_ext_url') {
        const urls = target.content.match(/https?:\/\/[^\s"'<>]+/g) ?? [];
        setOutputModal({ title: `URLs in ${target.name}`, body: urls.join('\n') || 'None found' });
        setOpsOpen(false);
        return;
      } else if (op.id === 'txt_wc') {
        const words = target.content.trim() ? target.content.trim().split(/\s+/).length : 0;
        setOutputModal({
          title: `Metrics — ${target.name}`,
          body: `Lines: ${lines.length}\nWords: ${words}\nBytes: ${getNodeBytes(target).length}`,
        });
        setOpsOpen(false);
        return;
      }
      upsertFile(dir, target.name, nextText, undefined, target.permissions);
      notify(`Applied ${op.name} to ${target.name}`);
      setOpsOpen(false);
      return;
    }

    // 6. Binary & Hex
    if (op.id.startsWith('bin_')) {
      const bytes = getNodeBytes(target);
      if (op.id === 'bin_xxd') {
        setOutputModal({ title: `Hex Dump — ${target.name}`, body: formatHexDump(bytes, 1024) });
      } else if (op.id === 'bin_elf_check') {
        const isElf = bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46;
        setOutputModal({
          title: `ELF / KPM Inspector — ${target.name}`,
          body: isElf
            ? `Valid ELF Binary\nClass: ${bytes[4] === 2 ? 'ELF64 (64-bit)' : 'ELF32 (32-bit)'}\nEndianness: ${bytes[5] === 1 ? 'Little Endian' : 'Big Endian'}\nKPM Magic: ${bytes[8] === 0x4b && bytes[9] === 0x50 ? 'Detected (KPM)' : 'Standard ELF'}`
            : `Not an ELF object.\nFirst 8 bytes: ${Array.from(bytes.slice(0, 8)).map((b) => b.toString(16).padStart(2, '0')).join(' ')}`,
        });
      } else if (op.id === 'bin_dex_check') {
        const sig = String.fromCharCode(...bytes.slice(0, 4));
        setOutputModal({
          title: `DEX / APK Header — ${target.name}`,
          body: `Magic Bytes: ${Array.from(bytes.slice(0, 4)).map((b) => b.toString(16).padStart(2, '0')).join(' ')} (${sig})\nFormat: ${bytes[0] === 0x50 && bytes[1] === 0x4b ? 'PK ZIP / APK Container' : sig === 'dex\n' ? 'Dalvik Executable (.dex)' : 'Raw / Text Payload'}`,
        });
      } else if (op.id === 'bin_strings') {
        const strs = decodeUtf8Safe(bytes).match(/[ -~]{4,}/g) ?? [];
        setOutputModal({ title: `Strings (>=4 chars) — ${target.name}`, body: strs.join('\n') || 'None found' });
      } else if (op.id === 'bin_pad_null') {
        const padded = new Uint8Array(bytes.length + 16);
        padded.set(bytes);
        upsertFile(dir, target.name, `[Binary padded +16 bytes]`, bytesToBase64(padded));
        notify(`Padded ${target.name} with 16 null bytes`);
      } else if (op.id === 'bin_strip_bom') {
        upsertFile(dir, target.name, target.content.replace(/^\uFEFF/, ''));
        notify(`Stripped UTF-8 BOM from ${target.name}`);
      } else if (op.id === 'bin_add_bom') {
        upsertFile(dir, target.name, '\uFEFF' + target.content);
        notify(`Prepended UTF-8 BOM to ${target.name}`);
      } else if (op.id === 'bin_split_half') {
        const mid = Math.ceil(bytes.length / 2);
        upsertFile(dir, `${target.name}.part1`, decodeUtf8Safe(bytes.slice(0, mid)), target.binaryBase64 ? bytesToBase64(bytes.slice(0, mid)) : undefined);
        upsertFile(dir, `${target.name}.part2`, decodeUtf8Safe(bytes.slice(mid)), target.binaryBase64 ? bytesToBase64(bytes.slice(mid)) : undefined);
        notify(`Split ${target.name} into .part1 and .part2`);
      } else if (op.id === 'bin_trunc_head') {
        upsertFile(dir, `${target.name}.head`, target.content.split('\n').slice(0, 10).join('\n'));
        notify(`Created ${target.name}.head`);
      } else if (op.id === 'bin_trunc_tail') {
        upsertFile(dir, `${target.name}.tail`, target.content.split('\n').slice(-10).join('\n'));
        notify(`Created ${target.name}.tail`);
      } else if (op.id === 'bin_patch_magic') {
        const magic = new Uint8Array([0x4b, 0x50, 0x4b, 0x31]);
        const patched = new Uint8Array(4 + bytes.length);
        patched.set(magic);
        patched.set(bytes, 4);
        upsertFile(dir, `${target.name}.patched`, `[Patched KPK1 Header]`, bytesToBase64(patched));
        notify(`Patched KPK1 magic into ${target.name}.patched`);
      } else if (op.id === 'bin_reverse_bytes') {
        const rev = new Uint8Array(bytes).reverse();
        upsertFile(dir, `${target.name}.rev`, `[Byte-swapped binary]`, bytesToBase64(rev));
        notify(`Created byte-reversed ${target.name}.rev`);
      } else if (op.id === 'bin_ascii_audit') {
        const nonAscii = bytes.filter((b) => b > 127 || (b < 32 && b !== 10 && b !== 13 && b !== 9)).length;
        setOutputModal({
          title: `ASCII Byte Audit — ${target.name}`,
          body: `Total Bytes: ${bytes.length}\nNon-ASCII / Control Bytes: ${nonAscii}`,
        });
      } else if (op.id === 'bin_c_array') {
        const arr = Array.from(bytes.slice(0, 256))
          .map((b) => `0x${b.toString(16).padStart(2, '0')}`)
          .join(', ');
        setOutputModal({
          title: `C Byte Array — ${target.name}`,
          body: `const uint8_t kpk_payload[${bytes.length}] = {\n  ${arr}${bytes.length > 256 ? ', ...' : ''}\n};`,
        });
      } else if (op.id === 'bin_export_raw') {
        triggerDownload(target.name, bytes);
        notify(`Downloaded ${target.name}`);
      } else if (op.id === 'bin_open_hex') {
        onOpenInEditor(target, 'hex');
      }
      setOpsOpen(false);
      return;
    }

    // 7. Permissions & 8. Systemless
    const modeMap: Record<string, string> = {
      perm_755: '0755',
      perm_644: '0644',
      perm_777: '0777',
      perm_600: '0600',
      perm_444: '0444',
    };
    if (modeMap[op.id]) {
      onUpdateNodes(
        nodes.map((n) => (n.path === target.path ? { ...n, permissions: modeMap[op.id], modifiedAt: Date.now() } : n))
      );
      onAudit('CHMOD', `${target.path} -> ${modeMap[op.id]}`, 'ALLOWED');
      notify(`Set mode ${modeMap[op.id]} on ${target.name}`);
    } else if (op.id === 'chown_root' || op.id === 'chown_shell' || op.id === 'chown_system') {
      const owner = op.id === 'chown_root' ? 'root' : op.id === 'chown_shell' ? 'shell' : 'system';
      onUpdateNodes(
        nodes.map((n) => (n.path === target.path ? { ...n, owner, group: owner, modifiedAt: Date.now() } : n))
      );
      notify(`Changed owner of ${target.name} to ${owner}:${owner}`);
    } else if (op.id === 'selinux_sys' || op.id === 'selinux_exec') {
      const ctx = op.id === 'selinux_sys' ? 'u:object_r:system_file:s0' : 'u:object_r:vendor_file:s0';
      onUpdateNodes(nodes.map((n) => (n.path === target.path ? { ...n, selinuxContext: ctx } : n)));
      notify(`SELinux context updated: ${ctx}`);
    } else if (op.id === 'kopam_unlock') {
      onGrantKopam();
      onUpdateNodes(nodes.map((n) => (n.path === target.path ? { ...n, protection: 'kopam' } : n)));
      notify(`KOPAM unlocked direct access for ${target.name}`);
    } else if (op.id === 'touch_now') {
      onUpdateNodes(nodes.map((n) => (n.path === target.path ? { ...n, modifiedAt: Date.now() } : n)));
      notify(`Refreshed timestamp on ${target.name}`);
    } else if (op.id === 'sys_backup') {
      upsertFile(dir, `${target.name}.bak`, target.content, target.binaryBase64, target.permissions);
      notify(`Created backup ${target.name}.bak`);
    } else if (op.id === 'sys_clone') {
      upsertFile(dir, `${target.name}_copy`, target.content, target.binaryBase64, target.permissions);
      notify(`Cloned ${target.name}`);
    } else if (op.id === 'sys_overlay') {
      upsertFile('/data/local/tmp', target.name, target.content, target.binaryBase64, target.permissions);
      onAudit('SYSTEMLESS_STAGE', `/data/local/tmp/${target.name}`, 'SYSTEMLESS');
      notify(`Staged ${target.name} in KOPAM OverlayFS`);
    } else if (op.id === 'sys_exec_send') {
      onSendToExecutor(target);
    } else if (op.id === 'sys_edit_send') {
      onOpenInEditor(target, 'code');
    } else if (op.id === 'sys_diff_bak') {
      onOpenInEditor(target, 'diff');
    }
    setOpsOpen(false);
  };

  const renderPane = (paneId: 'A' | 'B', dirPath: string, setDirPath: (p: string) => void) => {
    const dirNode = nodes.find((n) => n.path === dirPath);
    const locked = dirNode ? !hasAccess(dirNode) : false;
    const children = locked ? [] : getChildren(dirPath);
    const isFocused = activePane === paneId;

    return (
      <section
        onClick={() => setActivePane(paneId)}
        className={`flex flex-col rounded-xl border bg-[#0A0C10] overflow-hidden min-h-[360px] lg:min-h-[520px] ${
          isFocused ? 'border-[#FF5A1F]/60' : 'border-zinc-800/80'
        }`}
      >
        {/* Pane Path Header */}
        <div className="px-3 py-2.5 bg-[#101319] border-b border-zinc-800/80 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                navigateUp(dirPath, setDirPath);
              }}
              className="h-7 px-2 rounded bg-zinc-900 border border-zinc-800 text-xs font-mono-code text-zinc-300 hover:bg-zinc-800 shrink-0"
              title="Parent directory"
            >
              ..
            </button>
            <span className="text-xs font-mono-code text-zinc-200 truncate" title={dirPath}>
              {dirPath}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setDirPath('/storage/emulated/0/KPK_Workspace');
              }}
              className="h-7 px-2 rounded text-[11px] text-zinc-400 hover:text-white hover:bg-zinc-800 whitespace-nowrap"
            >
              /sdcard
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setDirPath('/etc');
              }}
              className="h-7 px-2 rounded text-[11px] text-zinc-400 hover:text-white hover:bg-zinc-800 whitespace-nowrap"
            >
              /etc
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setDirPath('/data/local/tmp');
              }}
              className="h-7 px-2 rounded text-[11px] text-zinc-400 hover:text-white hover:bg-zinc-800 whitespace-nowrap"
            >
              /tmp
            </button>
          </div>
        </div>

        {/* Pane Content */}
        {locked ? (
          <div className="flex-1 p-6 flex flex-col items-center justify-center text-center gap-3">
            <Lock className="w-8 h-8 text-[#FF5A1F]" />
            <div className="space-y-1 max-w-xs">
              <p className="text-sm font-medium text-zinc-100">Protected Path Gated</p>
              <p className="text-xs text-zinc-400">
                ZArchiver needs Root or Shizuku here. KPK unlocks this natively using KOPAM permission.
              </p>
            </div>
            <button
              type="button"
              onClick={onGrantKopam}
              className="h-10 px-4 rounded-lg bg-[#FF5A1F] text-white text-xs font-medium hover:bg-[#e54e17] transition-colors"
            >
              Grant KOPAM Access
            </button>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto divide-y divide-zinc-900/90">
            {children.length === 0 ? (
              <div className="p-8 text-center text-xs text-zinc-500">Empty directory</div>
            ) : (
              children.map((node) => {
                const isSelected = selectedPath === node.path;
                const isExec = /\.(sh|kpm|ko|zip)$/i.test(node.name);
                return (
                  <div
                    key={node.path}
                    onClick={() => {
                      setActivePane(paneId);
                      if (node.type === 'dir') {
                        setDirPath(node.path);
                      } else {
                        setSelectedPath(node.path);
                      }
                    }}
                    className={`px-3 py-2.5 min-h-[48px] flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                      isSelected ? 'bg-[#FF5A1F]/12' : 'hover:bg-zinc-900/70'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {node.type === 'dir' ? (
                        <Folder className="w-4 h-4 text-[#FF5A1F] shrink-0" />
                      ) : /\.zip$/i.test(node.name) ? (
                        <Archive className="w-4 h-4 text-amber-400 shrink-0" />
                      ) : (
                        <FileText className="w-4 h-4 text-zinc-400 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <p className="text-sm text-zinc-100 truncate">{node.name}</p>
                        <p className="text-[11px] font-mono-code text-zinc-500 truncate">
                          {node.permissions} · {node.owner}:{node.group} ·{' '}
                          {node.type === 'dir' ? 'dir' : formatBytes(node.size)}
                          {node.protection === 'readonly' ? ' · /system ro (overlay)' : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {node.type === 'dir' ? (
                        <ChevronRight className="w-4 h-4 text-zinc-600" />
                      ) : (
                        <>
                          {isExec && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSendToExecutor(node);
                              }}
                              title="Send to Executor"
                              className="h-8 w-8 rounded flex items-center justify-center text-zinc-400 hover:text-[#FF5A1F] hover:bg-zinc-800"
                            >
                              <Play className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenInEditor(node, 'code');
                            }}
                            title="Open in Linux Editor"
                            className="h-8 w-8 rounded flex items-center justify-center text-zinc-400 hover:text-white hover:bg-zinc-800"
                          >
                            <FileCode2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteNode(node);
                            }}
                            title="Delete"
                            className="h-8 w-8 rounded flex items-center justify-center text-zinc-500 hover:text-red-400 hover:bg-zinc-800"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </section>
    );
  };

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-5 py-4 pb-20 space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-semibold text-white">Kernel+ File Manager</h1>
          <p className="text-xs text-zinc-400">
            Dual-pane KOPAM file engine · Create, convert, zip/unzip, hex-patch, and 110+ operations without Root or Shizuku
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter current path..."
              className="h-9 pl-8 pr-3 w-44 sm:w-52 rounded-lg bg-[#0D1015] border border-zinc-800 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#FF5A1F]"
            />
          </div>

          <button
            type="button"
            onClick={() => setNewModal({ kind: 'file', name: '', content: '' })}
            className="h-9 px-3 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-200 hover:bg-zinc-800 flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New File</span>
          </button>

          <button
            type="button"
            onClick={() => setNewModal({ kind: 'dir', name: '', content: '' })}
            className="h-9 px-3 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-200 hover:bg-zinc-800 flex items-center gap-1.5 whitespace-nowrap"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span>New Folder</span>
          </button>

          <button
            type="button"
            onClick={handleOpenPhoneLive}
            className="h-9 px-3 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-200 hover:border-[#FF5A1F] hover:text-white flex items-center gap-1.5 whitespace-nowrap"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>Phone Files (Live)</span>
          </button>
          <input ref={uploadRef} type="file" multiple onChange={handleUploadRealFile} className="hidden" />

          <button
            type="button"
            onClick={() => {
              if (selectedNode && /\.(apk|zip)$/i.test(selectedNode.name)) {
                setApkModifierNode(selectedNode);
              } else {
                setApkModifierNode(null);
              }
            }}
            className="h-9 px-3 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-amber-300 hover:border-amber-400 flex items-center gap-1.5 whitespace-nowrap"
          >
            <Archive className="w-3.5 h-3.5" />
            <span>Modify APK / ZIP</span>
          </button>

          <button
            type="button"
            onClick={() => setOpsOpen(true)}
            className="h-9 px-3.5 rounded-lg bg-[#FF5A1F] text-white text-xs font-medium hover:bg-[#e54e17] flex items-center gap-1.5 whitespace-nowrap"
          >
            <Wrench className="w-3.5 h-3.5" />
            <span>110+ Tools & Converters</span>
          </button>
        </div>
      </div>

      {/* Mobile Pane Switcher + Selected File Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#0D1015] border border-zinc-800/80">
        <div className="flex items-center gap-1 lg:hidden">
          <button
            type="button"
            onClick={() => setActivePane('A')}
            className={`h-8 px-3 rounded-md text-xs font-medium ${
              activePane === 'A' ? 'bg-[#FF5A1F] text-white' : 'text-zinc-400 hover:text-white'
            }`}
          >
            Pane A
          </button>
          <button
            type="button"
            onClick={() => setActivePane('B')}
            className={`h-8 px-3 rounded-md text-xs font-medium ${
              activePane === 'B' ? 'bg-[#FF5A1F] text-white' : 'text-zinc-400 hover:text-white'
            }`}
          >
            Pane B
          </button>
        </div>

        <div className="text-xs text-zinc-300 font-mono-code truncate">
          {selectedNode ? `Selected: ${selectedNode.path} (${formatBytes(selectedNode.size)})` : 'Select a file to edit, convert, compress, or inspect'}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {selectedNode && selectedNode.type === 'file' && (
            <>
              {/\.(apk|zip|jar)$/i.test(selectedNode.name) && (
                <button
                  type="button"
                  onClick={() => setApkModifierNode(selectedNode)}
                  className="h-8 px-2.5 rounded-md bg-amber-500/15 border border-amber-500/40 text-xs text-amber-300 hover:bg-amber-500/25 whitespace-nowrap"
                >
                  Modify APK / ZIP
                </button>
              )}
              <button
                type="button"
                onClick={() => onOpenInEditor(selectedNode, 'hex')}
                className="h-8 px-2.5 rounded-md bg-zinc-900 border border-zinc-800 text-xs text-zinc-200 hover:border-[#FF5A1F] hover:text-white whitespace-nowrap"
              >
                HEX Edit
              </button>
              <button
                type="button"
                onClick={() => onOpenInEditor(selectedNode, 'text')}
                className="h-8 px-2.5 rounded-md bg-zinc-900 border border-zinc-800 text-xs text-zinc-200 hover:border-[#FF5A1F] hover:text-white whitespace-nowrap"
              >
                Text Edit
              </button>
              <button
                type="button"
                onClick={() => onOpenInEditor(selectedNode, 'code')}
                className="h-8 px-2.5 rounded-md bg-zinc-900 border border-zinc-800 text-xs text-zinc-200 hover:border-[#FF5A1F] hover:text-white whitespace-nowrap"
              >
                Code Edit
              </button>
              <button
                type="button"
                onClick={handleCopyBetweenPanes}
                className="h-8 px-2.5 rounded-md bg-zinc-900 border border-zinc-800 text-xs text-zinc-200 hover:bg-zinc-800 flex items-center gap-1.5 whitespace-nowrap"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                <span>Copy to Pane {activePane === 'A' ? 'B' : 'A'}</span>
              </button>
              <button
                type="button"
                onClick={() => triggerDownload(selectedNode.name, getNodeBytes(selectedNode))}
                className="h-8 px-2.5 rounded-md bg-zinc-900 border border-zinc-800 text-xs text-zinc-200 hover:bg-zinc-800 flex items-center gap-1.5 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export</span>
              </button>
              <button
                type="button"
                onClick={() => setOpsOpen(true)}
                className="h-8 px-2.5 rounded-md bg-zinc-900 border border-zinc-800 text-xs text-zinc-200 hover:bg-zinc-800 flex items-center gap-1.5 whitespace-nowrap"
              >
                <MoreHorizontal className="w-3.5 h-3.5" />
                <span>Actions</span>
              </button>
            </>
          )}
        </div>
      </div>

      {statusNote && (
        <div className="px-3 py-2 rounded-lg bg-emerald-950/50 border border-emerald-500/30 text-xs text-emerald-300 font-mono-code">
          {statusNote}
        </div>
      )}

      {/* Dual Pane Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className={activePane === 'A' ? 'block' : 'hidden lg:block'}>
          {renderPane('A', paneAPath, setPaneAPath)}
        </div>
        <div className={activePane === 'B' ? 'block' : 'hidden lg:block'}>
          {renderPane('B', paneBPath, setPaneBPath)}
        </div>
      </div>

      {/* 110+ Operations Modal */}
      {opsOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-3xl max-h-[88vh] bg-[#0B0D12] border border-zinc-800 rounded-t-2xl sm:rounded-2xl flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-white">
                  110+ Kernel+ File Operations
                </h2>
                <p className="text-xs text-zinc-400">
                  Target: {selectedNode ? selectedNode.path : `${currentPath} (current folder)`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpsOpen(false)}
                className="h-9 w-9 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-zinc-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 border-b border-zinc-800 space-y-2.5">
              <div className="relative">
                <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={opsSearch}
                  onChange={(e) => setOpsSearch(e.target.value)}
                  placeholder="Search 110+ tools (zip, yaml, sha256, elf, hex, chmod, base64...)"
                  className="w-full h-9 pl-9 pr-3 rounded-lg bg-black border border-zinc-800 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#FF5A1F]"
                />
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setOpsCategory(cat)}
                    className={`h-7 px-2.5 rounded-md text-xs whitespace-nowrap shrink-0 transition-colors ${
                      opsCategory === cat
                        ? 'bg-[#FF5A1F] text-white font-medium'
                        : 'bg-zinc-900 text-zinc-400 hover:text-white'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
              {filteredOps.map((op) => {
                const disabled = Boolean(op.requiresFile && (!selectedNode || selectedNode.type !== 'file'));
                return (
                  <button
                    key={op.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => runOperation(op)}
                    className={`text-left p-3 rounded-xl border transition-colors ${
                      disabled
                        ? 'border-zinc-900 bg-zinc-950/50 opacity-45 cursor-not-allowed'
                        : 'border-zinc-800/90 bg-[#11141B] hover:border-[#FF5A1F]/70 hover:bg-[#161A23]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-zinc-100">{op.name}</span>
                      <span className="text-[10px] font-mono-code text-zinc-500 shrink-0">{op.category}</span>
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-1">{op.summary}</p>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* New File / Folder Modal */}
      {newModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#0B0D12] border border-zinc-800 rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-white">
                {newModal.kind === 'dir' ? 'Create Directory' : 'Create File'}
              </h2>
              <button
                type="button"
                onClick={() => setNewModal(null)}
                className="h-8 w-8 rounded flex items-center justify-center text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="text"
              value={newModal.name}
              onChange={(e) => setNewModal({ ...newModal, name: e.target.value })}
              placeholder={newModal.kind === 'dir' ? 'directory_name' : 'filename.sh or config.json'}
              className="w-full h-10 px-3 rounded-lg bg-black border border-zinc-800 text-xs font-mono-code text-white focus:outline-none focus:border-[#FF5A1F]"
            />
            {newModal.kind === 'file' && (
              <textarea
                rows={5}
                value={newModal.content}
                onChange={(e) => setNewModal({ ...newModal, content: e.target.value })}
                placeholder="Initial content..."
                className="w-full p-3 rounded-lg bg-black border border-zinc-800 text-xs font-mono-code text-zinc-100 focus:outline-none focus:border-[#FF5A1F]"
              />
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewModal(null)}
                className="h-9 px-3 rounded-lg bg-zinc-900 text-xs text-zinc-300 hover:bg-zinc-800"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const clean = newModal.name.trim();
                  if (!clean) return;
                  if (newModal.kind === 'dir') {
                    const fullPath = `${currentPath === '/' ? '' : currentPath}/${clean}`;
                    onUpdateNodes([
                      ...nodes.filter((n) => n.path !== fullPath),
                      {
                        path: fullPath,
                        name: clean,
                        parentPath: currentPath,
                        type: 'dir',
                        content: '',
                        size: 4096,
                        permissions: '0755',
                        owner: 'u0_a241',
                        group: 'shell',
                        selinuxContext: 'u:object_r:shell_data_file:s0',
                        protection: 'standard',
                        modifiedAt: Date.now(),
                      },
                    ]);
                  } else {
                    upsertFile(currentPath, clean, newModal.content);
                  }
                  notify(`Created ${clean}`);
                  setNewModal(null);
                }}
                className="h-9 px-4 rounded-lg bg-[#FF5A1F] text-xs font-medium text-white hover:bg-[#e54e17]"
              >
                Create
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Inspection Output Modal */}
      {outputModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-2xl bg-[#0B0D12] border border-zinc-800 rounded-2xl overflow-hidden flex flex-col max-h-[80vh]">
            <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-white">{outputModal.title}</h2>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(outputModal.body);
                    notify('Copied inspection output');
                  }}
                  className="h-8 px-2.5 rounded bg-zinc-900 text-xs text-zinc-300 hover:bg-zinc-800 flex items-center gap-1"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy</span>
                </button>
                <button
                  type="button"
                  onClick={() => setOutputModal(null)}
                  className="h-8 w-8 rounded flex items-center justify-center text-zinc-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <pre className="p-4 text-xs font-mono-code text-zinc-200 overflow-auto whitespace-pre-wrap">
              {outputModal.body}
            </pre>
          </div>
        </div>
      )}

      {/* Live APK & ZIP Modifier */}
      {apkModifierNode !== undefined && (
        <ApkZipModifierModal
          initialNode={apkModifierNode}
          onSaveArchiveToVfs={async (targetPath, name, bytes, entryCount) => {
            const parentDir = targetPath.slice(0, targetPath.lastIndexOf('/')) || currentPath;
            const safePath = `${parentDir === '/' ? '' : parentDir}/${name}`;
            const b64 = bytesToBase64(bytes);
            const next = nodes.filter((n) => n.path !== safePath);
            next.push({
              path: safePath,
              name,
              parentPath: parentDir,
              type: 'file',
              content: `[APK/ZIP Archive: ${entryCount} entries]`,
              binaryBase64: b64,
              size: bytes.length,
              permissions: '0644',
              owner: 'u0_a241',
              group: 'shell',
              selinuxContext: 'u:object_r:shell_data_file:s0',
              protection: 'standard',
              modifiedAt: Date.now(),
            });
            onUpdateNodes(next);
            setSelectedPath(safePath);
            await writeLiveHandle(safePath, bytes);
            onAudit('APK_ZIP_REPACK', safePath, 'ALLOWED');
            notify(`Repacked ${name} (${formatBytes(bytes.length)})`);
          }}
          onClose={() => setApkModifierNode(undefined)}
        />
      )}
    </div>
  );
};
