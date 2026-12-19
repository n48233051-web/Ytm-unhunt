export type TabId = 'files' | 'commands' | 'executor' | 'editor' | 'kopam';

export type NodeType = 'file' | 'dir' | 'symlink';

export type ProtectionLevel = 'standard' | 'kopam' | 'kernel' | 'readonly';

export interface VfsNode {
  path: string;
  name: string;
  parentPath: string | null;
  type: NodeType;
  content: string;
  binaryBase64?: string;
  size: number;
  permissions: string; // e.g. '0755', '0644'
  owner: string;
  group: string;
  selinuxContext: string;
  protection: ProtectionLevel;
  modifiedAt: number;
  targetPath?: string; // for symlinks
}

export interface KopamScopes {
  directBlockIO: boolean;
  scopedStorageBypass: boolean;
  selinuxBridge: boolean;
  apkDexPatch: boolean;
  overlayMount: boolean;
}

export interface PermissionState {
  kopamGranted: boolean;
  kopamScopes: KopamScopes;
  rootDetected: boolean;
  shizukuActive: boolean;
}

export interface DeviceTelemetry {
  deviceModel: string;
  bitness: '64-bit' | '32-bit';
  arch: 'ARM64-v8a' | 'ARMv7-a';
  kernelVersion: string;
  androidVersion: string;
  selinuxMode: 'Enforcing' | 'Permissive';
  pageSize: '4KB' | '16KB';
}

export type PayloadKind = 'kpm' | 'ko' | 'sh' | 'zip';

export interface ExecutorModule {
  id: string;
  name: string;
  path: string;
  kind: PayloadKind;
  version: string;
  author: string;
  description: string;
  status: 'idle' | 'running' | 'loaded' | 'error';
  systemUntouched: boolean;
  loadedAt: number | null;
  hooks: string[];
  code: string;
  logs: string[];
}

export interface AuditEntry {
  id: string;
  timestamp: number;
  actor: 'KOPAM' | 'ROOT' | 'SHIZUKU' | 'KERNEL';
  action: string;
  target: string;
  outcome: 'ALLOWED' | 'BLOCKED' | 'SYSTEMLESS';
}

export interface EditorTab {
  id: string;
  path: string;
  name: string;
  content: string;
  originalContent: string;
  mode: 'code' | 'text' | 'hex' | 'diff';
  dirty: boolean;
}
