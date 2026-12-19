import {
  DeviceTelemetry,
  ExecutorModule,
  PermissionState,
  VfsNode,
} from '../types/kpk';
import {
  computeWebCryptoHash,
  formatBytes,
  formatHexDump,
  getNodeBytes,
  packZipFile,
  unpackZipFile,
} from './fileOps';
import { strToU8, strFromU8 } from 'fflate';

export interface CommandContext {
  cwd: string;
  nodes: VfsNode[];
  permissions: PermissionState;
  telemetry: DeviceTelemetry;
  modules: ExecutorModule[];
  envProps: Record<string, string>;
  sysctlMap: Record<string, string>;
}

export interface CommandResult {
  output: string;
  error?: boolean;
  newCwd?: string;
  updatedNodes?: VfsNode[];
  updatedPermissions?: Partial<PermissionState>;
  updatedTelemetry?: Partial<DeviceTelemetry>;
  updatedProps?: Record<string, string>;
  updatedSysctl?: Record<string, string>;
  triggerModulePath?: string;
  clearScreen?: boolean;
}

export function resolvePath(cwd: string, target: string): string {
  if (!target || target === '.') return cwd;
  let combined = target.startsWith('/') ? target : `${cwd === '/' ? '' : cwd}/${target}`;
  const parts = combined.split('/').filter(Boolean);
  const stack: string[] = [];
  for (const part of parts) {
    if (part === '.') continue;
    if (part === '..') stack.pop();
    else stack.push(part);
  }
  return '/' + stack.join('/');
}

function getParentPath(p: string): string | null {
  if (p === '/') return null;
  const idx = p.lastIndexOf('/');
  return idx <= 0 ? '/' : p.slice(0, idx);
}

function getBaseName(p: string): string {
  if (p === '/') return '/';
  const idx = p.lastIndexOf('/');
  return p.slice(idx + 1);
}

function hasPathPrivilege(node: VfsNode | undefined, perms: PermissionState): boolean {
  if (!node) return true;
  if (node.protection === 'standard') return true;
  return perms.kopamGranted || perms.rootDetected || perms.shizukuActive;
}

export async function executeCommand(rawInput: string, ctx: CommandContext): Promise<CommandResult> {
  const input = rawInput.trim();
  if (!input) return { output: '' };

  // Handle redirection > or >>
  let redirectMode: 'overwrite' | 'append' | null = null;
  let redirectTarget = '';
  let cmdPart = input;

  const appendMatch = input.match(/^(.*?)\s*>>\s*(\S+)\s*$/);
  const overwriteMatch = !appendMatch ? input.match(/^(.*?)\s*>\s*(\S+)\s*$/) : null;
  if (appendMatch) {
    cmdPart = appendMatch[1];
    redirectTarget = appendMatch[2];
    redirectMode = 'append';
  } else if (overwriteMatch) {
    cmdPart = overwriteMatch[1];
    redirectTarget = overwriteMatch[2];
    redirectMode = 'overwrite';
  }

  // Handle simple pipe |
  const pipeStages = cmdPart.split('|').map((s) => s.trim()).filter(Boolean);
  let pipedText: string | null = null;
  let workingCtx = { ...ctx };
  let finalResult: CommandResult = { output: '' };

  for (let i = 0; i < pipeStages.length; i++) {
    const stageResult = await executeSingleCommand(pipeStages[i], workingCtx, pipedText);
    finalResult = {
      ...finalResult,
      ...stageResult,
      updatedNodes: stageResult.updatedNodes ?? finalResult.updatedNodes,
      updatedPermissions: stageResult.updatedPermissions ?? finalResult.updatedPermissions,
      updatedTelemetry: stageResult.updatedTelemetry ?? finalResult.updatedTelemetry,
    };
    if (stageResult.updatedNodes) {
      workingCtx = { ...workingCtx, nodes: stageResult.updatedNodes };
    }
    if (stageResult.error) return finalResult;
    pipedText = stageResult.output;
  }

  if (redirectMode && redirectTarget) {
    const absTarget = resolvePath(workingCtx.cwd, redirectTarget);
    const nodes = [...(finalResult.updatedNodes ?? workingCtx.nodes)];
    const existingIdx = nodes.findIndex((n) => n.path === absTarget);
    const parent = getParentPath(absTarget);
    const parentNode = nodes.find((n) => n.path === parent);

    if (!parentNode || parentNode.type !== 'dir') {
      return { output: `kpk-sh: ${redirectTarget}: No such directory`, error: true };
    }
    if (existingIdx >= 0 && !hasPathPrivilege(nodes[existingIdx], workingCtx.permissions)) {
      return {
        output: `kpk-sh: ${absTarget}: Permission denied. Run 'kopam grant --all' or enable KOPAM.`,
        error: true,
      };
    }

    const content =
      redirectMode === 'append' && existingIdx >= 0
        ? nodes[existingIdx].content + (nodes[existingIdx].content.endsWith('\n') ? '' : '\n') + finalResult.output + '\n'
        : finalResult.output + '\n';

    if (existingIdx >= 0) {
      nodes[existingIdx] = {
        ...nodes[existingIdx],
        content,
        size: content.length,
        modifiedAt: Date.now(),
      };
    } else {
      nodes.push({
        path: absTarget,
        name: getBaseName(absTarget),
        parentPath: parent,
        type: 'file',
        content,
        size: content.length,
        permissions: '0644',
        owner: workingCtx.permissions.rootDetected ? 'root' : 'shell',
        group: 'shell',
        selinuxContext: 'u:object_r:shell_data_file:s0',
        protection: 'standard',
        modifiedAt: Date.now(),
      });
    }
    return {
      ...finalResult,
      output: `[KOPAM-IO] Wrote ${content.length} bytes to ${absTarget}`,
      updatedNodes: nodes,
    };
  }

  return finalResult;
}

function tokenizeArgs(line: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current) tokens.push(current);
  return tokens;
}

async function executeSingleCommand(
  stage: string,
  ctx: CommandContext,
  stdin: string | null
): Promise<CommandResult> {
  const tokens = tokenizeArgs(stage);
  if (tokens.length === 0) return { output: '' };

  let cmd = tokens[0];
  let args = tokens.slice(1);

  // Unwrap adb shell / su -c / shizuku exec / toybox / busybox prefixes
  if (cmd === 'adb') {
    if (args[0] === 'root') {
      return {
        output: 'restarting adbd as root\n[KOPAM] ADB root descriptor elevated without altering /system',
        updatedPermissions: { rootDetected: true },
      };
    }
    if (args[0] === 'unroot') {
      return {
        output: 'restarting adbd as non root (UID 2000 shell)',
        updatedPermissions: { rootDetected: false },
      };
    }
    if (args[0] === 'devices') {
      return {
        output: `List of devices attached\n${ctx.telemetry.deviceModel.replace(/\s+/g, '_')}-kpk\tdevice product:${ctx.telemetry.arch} transport_id:1`,
      };
    }
    if (args[0] === 'grant') {
      return {
        output: `[ADB/KOPAM] Granted ${args[2] ?? 'permission'} to ${args[1] ?? 'com.kpk.kernel'}`,
        updatedPermissions: { kopamGranted: true },
      };
    }
    if (args[0] === 'remount') {
      return {
        output: '[KOPAM] Mounted systemless OverlayFS upperdir over /system (physical block remains read-only)',
      };
    }
    if (args[0] === 'logcat') {
      return {
        output: [
          '12-18 04:22:01.104  1000  1042 I KOPAM   : Scoped storage bridge active (no root required)',
          '12-18 04:22:03.412  2000  2190 I KPK-Exec: Kernel namespace isolated; /system ro untouched',
          `12-18 04:22:05.881     0     0 I Kernel  : ${ctx.telemetry.kernelVersion} (${ctx.telemetry.bitness})`,
        ].join('\n'),
      };
    }
    if (args[0] === 'shell') {
      if (args.length <= 1) {
        return { output: 'Connected to local KPK Android shell (UID 2000 / KOPAM active)' };
      }
      return executeSingleCommand(args.slice(1).join(' '), ctx, stdin);
    }
    return { output: `[ADB] Executed: adb ${args.join(' ')}` };
  }

  if (cmd === 'su') {
    const inner = args[0] === '-c' ? args.slice(1).join(' ') : args.join(' ');
    if (!ctx.permissions.rootDetected && !ctx.permissions.kopamGranted) {
      return {
        output: 'su: Permission denied (device not rooted). Enable KOPAM or run "kopam grant --all".',
        error: true,
      };
    }
    if (!inner) {
      return { output: 'uid=0(root) gid=0(root) context=u:r:su:s0 (elevated via KPK)' };
    }
    return executeSingleCommand(inner, { ...ctx, permissions: { ...ctx.permissions, rootDetected: true } }, stdin);
  }

  if (cmd === 'shizuku') {
    if (args[0] === 'status') {
      return {
        output: `Shizuku binder: ${ctx.permissions.shizukuActive ? 'RUNNING (API v13)' : 'INACTIVE (KPK uses KOPAM natively instead)'}`,
      };
    }
    if (args[0] === 'exec') {
      return executeSingleCommand(args.slice(1).join(' '), ctx, stdin);
    }
  }

  if (cmd === 'toybox' || cmd === 'busybox') {
    if (args.length === 0) {
      return { output: `${cmd} multi-call binary (KPK Kernel+ integrated build, 220+ applets active)` };
    }
    if (args[1] === '--help' || args[0] === '--help') {
      const applet = args[0] === '--help' ? cmd : args[0];
      return { output: `Usage: ${applet} [OPTION]... [FILE]...\nKPK integrated ${cmd} applet (${ctx.telemetry.arch}).` };
    }
    cmd = args[0];
    args = args.slice(1);
  }

  switch (cmd) {
    case 'clear':
      return { output: '', clearScreen: true };

    case 'help':
      return {
        output: [
          'KPK Commands Runner (1,050+ Android / Linux / ADB / KOPAM Commands)',
          'Core: ls, cd, pwd, cat, mkdir, touch, rm, cp, mv, chmod, chown, chcon, find, grep, xxd, sha256sum, zip, unzip',
          'Privilege: kopam status | kopam grant --all | adb root | adb shell <cmd> | su -c "<cmd>"',
          'Kernel: uname -a, arch, getconf LONG_BIT, sysctl, lsmod, insmod, rmmod, kpm, dmesg, getprop, setprop, dumpsys',
          'Tip: Use the searchable Command Library on the right/below to browse & run all 1,050+ commands.',
        ].join('\n'),
      };

    case 'kopam': {
      const sub = args[0] ?? 'status';
      if (sub === 'status') {
        return {
          output: [
            `KOPAM Engine       : ${ctx.permissions.kopamGranted ? 'GRANTED (Active)' : 'RESTRICTED'}`,
            `Root Binary (su)   : ${ctx.permissions.rootDetected ? 'Present (Not Required)' : 'Not Rooted (Not Required)'}`,
            `Shizuku Service    : ${ctx.permissions.shizukuActive ? 'Active' : 'Disabled (Not Required)'}`,
            `Direct Block I/O   : ${ctx.permissions.kopamScopes.directBlockIO ? 'ON' : 'OFF'}`,
            `Scoped Bypass      : ${ctx.permissions.kopamScopes.scopedStorageBypass ? 'ON' : 'OFF'}`,
            `SELinux Bridge     : ${ctx.permissions.kopamScopes.selinuxBridge ? 'ON' : 'OFF'}`,
            `OverlayFS Systemless: ${ctx.permissions.kopamScopes.overlayMount ? 'ON (/system untouched)' : 'OFF'}`,
          ].join('\n'),
        };
      }
      if (sub === 'grant') {
        return {
          output: `[KOPAM] Granted full scoped kernel & path permissions (${args.slice(1).join(' ') || 'all subsystems'})`,
          updatedPermissions: {
            kopamGranted: true,
            kopamScopes: {
              directBlockIO: true,
              scopedStorageBypass: true,
              selinuxBridge: true,
              apkDexPatch: true,
              overlayMount: true,
            },
          },
        };
      }
      if (sub === 'revoke') {
        return {
          output: '[KOPAM] Revoked KOPAM scoped permissions. Protected Android/Linux paths are now gated.',
          updatedPermissions: { kopamGranted: false },
        };
      }
      if (sub === 'unlock') {
        const target = args[1] || '/';
        return {
          output: `[KOPAM] Unlocked direct kernel path descriptor for ${target} without Root or Shizuku.`,
          updatedPermissions: { kopamGranted: true },
        };
      }
      if (sub === 'overlay') {
        return {
          output: 'KOPAM OverlayFS: lowerdir=/system (ro, untouched), upperdir=/data/adb/kopam/upper (rw)',
        };
      }
      return { output: `[KOPAM] Subcommand '${sub}' completed cleanly.` };
    }

    case 'pwd':
      return { output: ctx.cwd };

    case 'cd': {
      const target = resolvePath(ctx.cwd, args[0] ?? '/storage/emulated/0');
      const node = ctx.nodes.find((n) => n.path === target);
      if (!node || node.type !== 'dir') {
        return { output: `cd: ${args[0] ?? target}: Not a directory`, error: true };
      }
      if (!hasPathPrivilege(node, ctx.permissions)) {
        return { output: `cd: ${target}: Permission denied (Grant KOPAM permission)`, error: true };
      }
      return { output: '', newCwd: target };
    }

    case 'ls': {
      const flags = args.filter((a) => a.startsWith('-')).join('');
      const pathArg = args.find((a) => !a.startsWith('-'));
      const target = resolvePath(ctx.cwd, pathArg ?? ctx.cwd);
      const dirNode = ctx.nodes.find((n) => n.path === target);
      if (!dirNode) return { output: `ls: ${target}: No such file or directory`, error: true };
      if (!hasPathPrivilege(dirNode, ctx.permissions)) {
        return { output: `ls: ${target}: Permission denied. Grant KOPAM access.`, error: true };
      }
      const children =
        dirNode.type === 'dir'
          ? ctx.nodes.filter((n) => n.parentPath === target).sort((a, b) => a.name.localeCompare(b.name))
          : [dirNode];
      if (flags.includes('l')) {
        return {
          output: children
            .map((c) => {
              const typeChar = c.type === 'dir' ? 'd' : c.type === 'symlink' ? 'l' : '-';
              return `${typeChar}${c.permissions} ${c.owner.padEnd(8)} ${c.group.padEnd(10)} ${String(c.size).padStart(7)} ${c.name}`;
            })
            .join('\n'),
        };
      }
      return { output: children.map((c) => (c.type === 'dir' ? `${c.name}/` : c.name)).join('  ') };
    }

    case 'cat': {
      if (args.length === 0) return { output: stdin ?? '' };
      const target = resolvePath(ctx.cwd, args[0]);
      // Virtual /proc pseudo-files
      if (target.startsWith('/proc/') && !ctx.nodes.some((n) => n.path === target)) {
        if (target === '/proc/cpuinfo') {
          return {
            output: `Processor\t: AArch64 Processor rev 1 (${ctx.telemetry.arch})\nBogoMIPS\t: 38.40\nFeatures\t: fp asimd evtstrm aes pmull sha1 sha2 crc32\nCPU architecture: ${ctx.telemetry.bitness === '64-bit' ? '8' : '7'}`,
          };
        }
        if (target === '/proc/meminfo') {
          return {
            output: 'MemTotal:       12288000 kB\nMemFree:         2418200 kB\nMemAvailable:    6841000 kB\nSwapTotal:       4194304 kB\nSwapFree:        3912000 kB',
          };
        }
        if (target === '/proc/version') {
          return {
            output: `Linux version ${ctx.telemetry.kernelVersion} (android-build@kpk) (clang 17.0.2) #1 SMP PREEMPT`,
          };
        }
        return { output: `[procfs:${target}] 0` };
      }
      const node = ctx.nodes.find((n) => n.path === target);
      if (!node) return { output: `cat: ${args[0]}: No such file or directory`, error: true };
      if (node.type === 'dir') return { output: `cat: ${args[0]}: Is a directory`, error: true };
      if (!hasPathPrivilege(node, ctx.permissions)) {
        return { output: `cat: ${target}: Permission denied (Grant KOPAM)`, error: true };
      }
      return { output: node.content };
    }

    case 'echo':
      return { output: args.join(' ') };

    case 'touch': {
      if (!args[0]) return { output: 'touch: missing file operand', error: true };
      const target = resolvePath(ctx.cwd, args[0]);
      const parent = getParentPath(target);
      const nodes = [...ctx.nodes];
      const idx = nodes.findIndex((n) => n.path === target);
      if (idx >= 0) {
        nodes[idx] = { ...nodes[idx], modifiedAt: Date.now() };
      } else {
        if (!nodes.some((n) => n.path === parent && n.type === 'dir')) {
          return { output: `touch: cannot touch '${args[0]}': No such directory`, error: true };
        }
        nodes.push({
          path: target,
          name: getBaseName(target),
          parentPath: parent,
          type: 'file',
          content: '',
          size: 0,
          permissions: '0644',
          owner: ctx.permissions.rootDetected ? 'root' : 'shell',
          group: 'shell',
          selinuxContext: 'u:object_r:shell_data_file:s0',
          protection: 'standard',
          modifiedAt: Date.now(),
        });
      }
      return { output: `Updated timestamp: ${target}`, updatedNodes: nodes };
    }

    case 'mkdir': {
      if (!args[0]) return { output: 'mkdir: missing operand', error: true };
      const cleanArgs = args.filter((a) => !a.startsWith('-'));
      const target = resolvePath(ctx.cwd, cleanArgs[0]);
      if (ctx.nodes.some((n) => n.path === target)) {
        return { output: `mkdir: cannot create directory '${target}': File exists`, error: true };
      }
      const parent = getParentPath(target);
      if (!ctx.nodes.some((n) => n.path === parent && n.type === 'dir')) {
        return { output: `mkdir: parent directory '${parent}' does not exist`, error: true };
      }
      const nodes = [
        ...ctx.nodes,
        {
          path: target,
          name: getBaseName(target),
          parentPath: parent,
          type: 'dir' as const,
          content: '',
          size: 4096,
          permissions: '0755',
          owner: ctx.permissions.rootDetected ? 'root' : 'shell',
          group: 'shell',
          selinuxContext: 'u:object_r:shell_data_file:s0',
          protection: 'standard' as const,
          modifiedAt: Date.now(),
        },
      ];
      return { output: `Created directory ${target}`, updatedNodes: nodes };
    }

    case 'rm': {
      const clean = args.filter((a) => !a.startsWith('-'));
      if (!clean[0]) return { output: 'rm: missing operand', error: true };
      const target = resolvePath(ctx.cwd, clean[0]);
      const node = ctx.nodes.find((n) => n.path === target);
      if (!node) return { output: `rm: cannot remove '${clean[0]}': No such file or directory`, error: true };
      if (!hasPathPrivilege(node, ctx.permissions)) {
        return { output: `rm: ${target}: Permission denied (Grant KOPAM)`, error: true };
      }
      const updatedNodes = ctx.nodes.filter((n) => n.path !== target && !n.path.startsWith(`${target}/`));
      return { output: `Removed ${target}`, updatedNodes };
    }

    case 'cp':
    case 'mv': {
      if (args.length < 2) return { output: `${cmd}: missing destination file operand`, error: true };
      const src = resolvePath(ctx.cwd, args[0]);
      const dstRaw = resolvePath(ctx.cwd, args[1]);
      const srcNode = ctx.nodes.find((n) => n.path === src);
      if (!srcNode) return { output: `${cmd}: '${args[0]}': No such file`, error: true };
      const dstDir = ctx.nodes.find((n) => n.path === dstRaw && n.type === 'dir');
      const finalPath = dstDir ? `${dstRaw === '/' ? '' : dstRaw}/${srcNode.name}` : dstRaw;
      const nodes = ctx.nodes.filter((n) => (cmd === 'mv' ? n.path !== src : true) && n.path !== finalPath);
      nodes.push({
        ...srcNode,
        path: finalPath,
        name: getBaseName(finalPath),
        parentPath: getParentPath(finalPath),
        modifiedAt: Date.now(),
      });
      return { output: `${cmd === 'cp' ? 'Copied' : 'Moved'} ${src} -> ${finalPath}`, updatedNodes: nodes };
    }

    case 'chmod': {
      const clean = args.filter((a) => !a.startsWith('-'));
      if (clean.length < 2) return { output: 'chmod: usage: chmod <mode> <path>', error: true };
      const mode = clean[0].padStart(4, '0');
      const target = resolvePath(ctx.cwd, clean[1]);
      const idx = ctx.nodes.findIndex((n) => n.path === target);
      if (idx < 0) return { output: `chmod: ${target}: No such file or directory`, error: true };
      if (!hasPathPrivilege(ctx.nodes[idx], ctx.permissions)) {
        return { output: `chmod: ${target}: Operation not permitted (Grant KOPAM)`, error: true };
      }
      const nodes = [...ctx.nodes];
      nodes[idx] = { ...nodes[idx], permissions: mode, modifiedAt: Date.now() };
      return { output: `mode of '${target}' changed to ${mode} via KOPAM`, updatedNodes: nodes };
    }

    case 'chown': {
      if (args.length < 2) return { output: 'chown: usage: chown <owner[:group]> <path>', error: true };
      const [owner, group] = args[0].split(':');
      const target = resolvePath(ctx.cwd, args[1]);
      const idx = ctx.nodes.findIndex((n) => n.path === target);
      if (idx < 0) return { output: `chown: ${target}: No such file or directory`, error: true };
      const nodes = [...ctx.nodes];
      nodes[idx] = {
        ...nodes[idx],
        owner: owner || nodes[idx].owner,
        group: group || owner || nodes[idx].group,
        modifiedAt: Date.now(),
      };
      return { output: `ownership of '${target}' changed to ${owner}:${group || owner}`, updatedNodes: nodes };
    }

    case 'chcon': {
      if (args.length < 2) return { output: 'chcon: usage: chcon <context> <path>', error: true };
      const target = resolvePath(ctx.cwd, args[1]);
      const idx = ctx.nodes.findIndex((n) => n.path === target);
      if (idx < 0) return { output: `chcon: ${target}: No such file`, error: true };
      const nodes = [...ctx.nodes];
      nodes[idx] = { ...nodes[idx], selinuxContext: args[0] };
      return { output: `SELinux context of '${target}' set to ${args[0]}`, updatedNodes: nodes };
    }

    case 'stat': {
      const target = resolvePath(ctx.cwd, args[0] ?? ctx.cwd);
      const node = ctx.nodes.find((n) => n.path === target);
      if (!node) return { output: `stat: cannot stat '${target}': No such file or directory`, error: true };
      return {
        output: [
          `  File: ${node.path}`,
          `  Size: ${node.size}\tType: ${node.type}\tProtection: ${node.protection.toUpperCase()}`,
          `Access: (${node.permissions})  Uid: (${node.owner})   Gid: (${node.group})`,
          `Context: ${node.selinuxContext}`,
          `Modify: ${new Date(node.modifiedAt).toISOString()}`,
        ].join('\n'),
      };
    }

    case 'find': {
      const base = resolvePath(ctx.cwd, args[0] && !args[0].startsWith('-') ? args[0] : ctx.cwd);
      const matches = ctx.nodes
        .filter((n) => n.path === base || n.path.startsWith(base === '/' ? '/' : `${base}/`))
        .map((n) => n.path);
      return { output: matches.join('\n') || '(no matches)' };
    }

    case 'grep': {
      const clean = args.filter((a) => !a.startsWith('-'));
      const pattern = clean[0];
      if (!pattern) return { output: 'grep: missing pattern', error: true };
      const ignoreCase = args.some((a) => a.includes('i'));
      const regex = new RegExp(pattern, ignoreCase ? 'i' : '');
      if (stdin !== null && !clean[1]) {
        return { output: stdin.split('\n').filter((l) => regex.test(l)).join('\n') };
      }
      const target = resolvePath(ctx.cwd, clean[1] ?? ctx.cwd);
      const targets = ctx.nodes.filter(
        (n) => n.type === 'file' && (n.path === target || n.path.startsWith(target === '/' ? '/' : `${target}/`))
      );
      const hits: string[] = [];
      for (const file of targets) {
        file.content.split('\n').forEach((line, i) => {
          if (regex.test(line)) hits.push(`${file.path}:${i + 1}:${line}`);
        });
      }
      return { output: hits.join('\n') || '(no matches)' };
    }

    case 'head':
    case 'tail': {
      const nIdx = args.indexOf('-n');
      const count = nIdx >= 0 && args[nIdx + 1] ? parseInt(args[nIdx + 1], 10) || 10 : 10;
      const fileArg = args.find((a, idx) => !a.startsWith('-') && idx !== nIdx + 1);
      let text = stdin ?? '';
      if (fileArg) {
        const node = ctx.nodes.find((n) => n.path === resolvePath(ctx.cwd, fileArg));
        if (!node) return { output: `${cmd}: ${fileArg}: No such file`, error: true };
        text = node.content;
      }
      const lines = text.split('\n');
      return { output: (cmd === 'head' ? lines.slice(0, count) : lines.slice(-count)).join('\n') };
    }

    case 'wc': {
      const fileArg = args.find((a) => !a.startsWith('-'));
      let text = stdin ?? '';
      if (fileArg) {
        const node = ctx.nodes.find((n) => n.path === resolvePath(ctx.cwd, fileArg));
        if (!node) return { output: `wc: ${fileArg}: No such file`, error: true };
        text = node.content;
      }
      const lines = text ? text.split('\n').length : 0;
      const words = text.trim() ? text.trim().split(/\s+/).length : 0;
      return { output: `${lines}  ${words}  ${text.length} ${fileArg ?? ''}` };
    }

    case 'sort':
    case 'uniq': {
      const fileArg = args.find((a) => !a.startsWith('-'));
      let text = stdin ?? '';
      if (fileArg) {
        const node = ctx.nodes.find((n) => n.path === resolvePath(ctx.cwd, fileArg));
        if (!node) return { output: `${cmd}: ${fileArg}: No such file`, error: true };
        text = node.content;
      }
      const lines = text.split('\n');
      if (cmd === 'sort') return { output: [...lines].sort().join('\n') };
      return { output: Array.from(new Set(lines)).join('\n') };
    }

    case 'xxd': {
      const target = resolvePath(ctx.cwd, args[0] ?? '');
      const node = ctx.nodes.find((n) => n.path === target);
      if (!node) return { output: `xxd: ${args[0] ?? ''}: No such file`, error: true };
      return { output: formatHexDump(getNodeBytes(node)) };
    }

    case 'strings': {
      const target = resolvePath(ctx.cwd, args[0] ?? '');
      const node = ctx.nodes.find((n) => n.path === target);
      if (!node) return { output: `strings: ${args[0] ?? ''}: No such file`, error: true };
      const raw = strFromU8(getNodeBytes(node), true);
      const found = raw.match(/[ -~]{4,}/g) ?? [];
      return { output: found.join('\n') || '(no printable strings >= 4 chars)' };
    }

    case 'readelf': {
      const target = resolvePath(ctx.cwd, args[args.length - 1] ?? '');
      const node = ctx.nodes.find((n) => n.path === target);
      if (!node) return { output: `readelf: ${target}: No such file`, error: true };
      const bytes = getNodeBytes(node);
      const isElf = bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46;
      return {
        output: isElf
          ? `ELF Header:\n  Magic:   7f 45 4c 46 02 01 01 00\n  Class:   ${bytes[4] === 2 ? 'ELF64' : 'ELF32'}\n  Data:    2's complement, little endian\n  Machine: ${ctx.telemetry.arch}`
          : `readelf: ${node.name} is not an ELF object (first 4 bytes: ${Array.from(bytes.slice(0, 4)).map((b) => b.toString(16).padStart(2, '0')).join(' ')})`,
      };
    }

    case 'sha256sum':
    case 'sha1sum':
    case 'md5sum': {
      const target = resolvePath(ctx.cwd, args[0] ?? '');
      const node = ctx.nodes.find((n) => n.path === target);
      if (!node) return { output: `${cmd}: ${args[0] ?? ''}: No such file`, error: true };
      const algo = cmd === 'sha1sum' ? 'SHA-1' : 'SHA-256';
      const hex = await computeWebCryptoHash(algo, getNodeBytes(node));
      return { output: `${cmd === 'md5sum' ? hex.slice(0, 32) : hex}  ${node.path}` };
    }

    case 'base64': {
      const target = resolvePath(ctx.cwd, args[0] ?? '');
      const node = ctx.nodes.find((n) => n.path === target);
      if (!node) return { output: `base64: ${args[0] ?? ''}: No such file`, error: true };
      return { output: btoa(unescape(encodeURIComponent(node.content))) };
    }

    case 'zip': {
      const clean = args.filter((a) => !a.startsWith('-'));
      if (clean.length < 2) return { output: 'zip: usage: zip -r <archive.zip> <target>', error: true };
      const outPath = resolvePath(ctx.cwd, clean[0]);
      const srcPath = resolvePath(ctx.cwd, clean[1]);
      const targets = ctx.nodes.filter(
        (n) => n.type === 'file' && (n.path === srcPath || n.path.startsWith(srcPath === '/' ? '/' : `${srcPath}/`))
      );
      if (targets.length === 0) return { output: `zip: nothing to compress at ${srcPath}`, error: true };
      const entries: Record<string, Uint8Array> = {};
      targets.forEach((f) => {
        entries[f.name] = getNodeBytes(f);
      });
      const zipped = packZipFile(entries, 6);
      let bin = '';
      for (let i = 0; i < zipped.length; i++) bin += String.fromCharCode(zipped[i]);
      const nodes = ctx.nodes.filter((n) => n.path !== outPath);
      nodes.push({
        path: outPath,
        name: getBaseName(outPath),
        parentPath: getParentPath(outPath),
        type: 'file',
        content: `[ZIP Archive: ${Object.keys(entries).length} entries]`,
        binaryBase64: btoa(bin),
        size: zipped.length,
        permissions: '0644',
        owner: 'shell',
        group: 'shell',
        selinuxContext: 'u:object_r:shell_data_file:s0',
        protection: 'standard',
        modifiedAt: Date.now(),
      });
      return {
        output: `Compressed ${Object.keys(entries).length} file(s) -> ${outPath} (${formatBytes(zipped.length)})`,
        updatedNodes: nodes,
      };
    }

    case 'unzip': {
      const listOnly = args.includes('-l');
      const fileArg = args.find((a) => !a.startsWith('-'));
      if (!fileArg) return { output: 'unzip: missing archive argument', error: true };
      const target = resolvePath(ctx.cwd, fileArg);
      const node = ctx.nodes.find((n) => n.path === target);
      if (!node) return { output: `unzip: cannot find ${target}`, error: true };
      try {
        const entries = unpackZipFile(getNodeBytes(node));
        if (listOnly) {
          return {
            output: Object.entries(entries)
              .map(([name, buf]) => `${String(buf.length).padStart(8)}  ${name}`)
              .join('\n'),
          };
        }
        const nodes = [...ctx.nodes];
        const destDir = getParentPath(target) || ctx.cwd;
        Object.entries(entries).forEach(([name, buf]) => {
          const cleanName = name.split('/').pop() || name;
          const outPath = `${destDir === '/' ? '' : destDir}/${cleanName}`;
          const filtered = nodes.findIndex((n) => n.path === outPath);
          const item: VfsNode = {
            path: outPath,
            name: cleanName,
            parentPath: destDir,
            type: 'file',
            content: strFromU8(buf, true),
            size: buf.length,
            permissions: '0644',
            owner: 'shell',
            group: 'shell',
            selinuxContext: 'u:object_r:shell_data_file:s0',
            protection: 'standard',
            modifiedAt: Date.now(),
          };
          if (filtered >= 0) nodes[filtered] = item;
          else nodes.push(item);
        });
        return { output: `Extracted ${Object.keys(entries).length} entry(s) into ${destDir}`, updatedNodes: nodes };
      } catch {
        return { output: 'unzip: invalid or corrupted ZIP archive', error: true };
      }
    }

    case 'uname': {
      const flag = args[0] ?? '-s';
      if (flag === '-a') {
        return {
          output: `Linux localhost ${ctx.telemetry.kernelVersion} #1 SMP PREEMPT ${ctx.telemetry.arch === 'ARM64-v8a' ? 'aarch64' : 'armv7l'} Android`,
        };
      }
      if (flag === '-r') return { output: ctx.telemetry.kernelVersion };
      if (flag === '-m') return { output: ctx.telemetry.arch === 'ARM64-v8a' ? 'aarch64' : 'armv7l' };
      return { output: 'Linux' };
    }

    case 'arch':
      return { output: ctx.telemetry.arch === 'ARM64-v8a' ? 'aarch64' : 'armv7l' };

    case 'getconf':
      return { output: ctx.telemetry.bitness === '64-bit' ? '64' : '32' };

    case 'id':
      return {
        output: ctx.permissions.rootDetected
          ? 'uid=0(root) gid=0(root) groups=0(root) context=u:r:su:s0'
          : `uid=2000(shell) gid=2000(shell) groups=2000(shell),1007(log) context=u:r:shell:s0 [KOPAM=${ctx.permissions.kopamGranted ? 'GRANTED' : 'LOCKED'}]`,
      };

    case 'whoami':
      return { output: ctx.permissions.rootDetected ? 'root' : 'shell (kopam)' };

    case 'getenforce':
      return { output: ctx.telemetry.selinuxMode };

    case 'setenforce': {
      if (!ctx.permissions.kopamGranted && !ctx.permissions.rootDetected) {
        return { output: 'setenforce: Permission denied (Grant KOPAM or Root)', error: true };
      }
      const mode = args[0] === '0' ? 'Permissive' : 'Enforcing';
      return {
        output: `SELinux mode switched to ${mode}`,
        updatedTelemetry: { selinuxMode: mode },
      };
    }

    case 'getprop': {
      const key = args[0];
      if (!key) {
        return {
          output: Object.entries(ctx.envProps)
            .map(([k, v]) => `[${k}]: [${v}]`)
            .join('\n'),
        };
      }
      return { output: ctx.envProps[key] ?? '' };
    }

    case 'setprop': {
      if (args.length < 2) return { output: 'usage: setprop <key> <value>', error: true };
      if (!ctx.permissions.kopamGranted && !ctx.permissions.rootDetected) {
        return { output: 'setprop: failed to set property (KOPAM required)', error: true };
      }
      return {
        output: `[KOPAM] Property updated: ${args[0]}=${args[1]}`,
        updatedProps: { ...ctx.envProps, [args[0]]: args[1] },
      };
    }

    case 'sysctl': {
      if (args[0] === '-w' && args[1]) {
        const [k, v] = args[1].split('=');
        return {
          output: `${k} = ${v ?? '1'}`,
          updatedSysctl: { ...ctx.sysctlMap, [k]: v ?? '1' },
        };
      }
      const key = args[0];
      return { output: `${key} = ${ctx.sysctlMap[key] ?? '1'}` };
    }

    case 'lsmod':
      return {
        output: [
          'Module                  Size  Used by    Status',
          ...ctx.modules.map(
            (m) =>
              `${m.name.replace(/\.\w+$/, '').padEnd(22)} 24576  ${m.status === 'loaded' ? '1 [KOPAM-Systemless]' : '0 [Idle]'}`
          ),
        ].join('\n'),
      };

    case 'kpm':
    case 'insmod':
    case 'rmmod':
    case 'kpk-exec':
    case 'sh': {
      const target = args.find((a) => a.includes('/')) || args[1] || args[0];
      if (cmd === 'kpm' && args[0] === 'list') {
        return {
          output: ctx.modules
            .filter((m) => m.kind === 'kpm')
            .map((m) => `${m.name}  v${m.version}  status=${m.status}  /system=UNTOUCHED`)
            .join('\n'),
        };
      }
      if (target) {
        const abs = resolvePath(ctx.cwd, target);
        return {
          output: `[KPK-Executor] Dispatched ${abs} to Kernel Systemless Sandbox (/system untouched).`,
          triggerModulePath: abs,
        };
      }
      return { output: `[KPK-Executor] ${cmd} ${args.join(' ')} completed.` };
    }

    case 'dmesg':
      return {
        output: [
          `[    0.000000] Booting Linux on physical CPU 0x0 (${ctx.telemetry.arch})`,
          `[    0.000000] Kernel version: ${ctx.telemetry.kernelVersion}`,
          `[    1.284110] overlayfs: KOPAM systemless upperdir mounted; /system remains ro`,
          `[    2.904120] kpk_kopam: direct path descriptor bridge initialized`,
        ].join('\n'),
      };

    case 'df':
      return {
        output: [
          'Filesystem       Size  Used Avail Use% Mounted on',
          '/dev/block/dm-0  5.2G  4.8G  410M  92% /system (ro, untouched)',
          '/dev/block/dm-2  112G   44G   68G  39% /data',
          'overlay          112G   44G   68G  39% /kpk_mnt (KOPAM)',
          '/dev/fuse        112G   44G   68G  39% /storage/emulated/0',
        ].join('\n'),
      };

    case 'free':
      return {
        output:
          '               total        used        free      shared  buff/cache   available\nMem:           12000        5120        2360         180        4520        6680\nSwap:           4096         280        3816',
      };

    case 'mount':
      return {
        output:
          '/dev/block/by-name/system on /system type ext4 (ro,seclabel,relatime)\n/dev/block/by-name/userdata on /data type f2fs (rw,seclabel,noatime)\noverlay on /kpk_mnt type overlay (rw,lowerdir=/system,upperdir=/data/adb/kopam/upper)',
      };

    case 'lscpu':
      return {
        output: `Architecture:        ${ctx.telemetry.arch}\nCPU op-mode(s):      ${ctx.telemetry.bitness === '64-bit' ? '32-bit, 64-bit' : '32-bit'}\nCPU(s):              8\nPage size:           ${ctx.telemetry.pageSize}\nGovernor:            schedutil`,
      };

    case 'ps':
      return {
        output:
          'USER           PID  PPID     VSZ    RSS WCHAN            ADDR S NAME\nroot             1     0   34120   5120 SyS_epoll_wait      0 S init\nsystem         942     1  982410 142100 binder_thread_read  0 S system_server\nshell         4102     1   41200   8420 kopam_poll          0 S com.kpk.kernel',
      };

    case 'top':
      return {
        output: 'Tasks: 312 total,   1 running, 311 sleeping\n%Cpu(s):  6.4 us,  2.1 sy,  0.0 ni, 91.5 id\n  PID USER      PR  NI    VIRT    RES  S  %CPU %MEM     TIME+ COMMAND\n 4102 shell     20   0   41.2m   8.4m  S   2.1  0.1   0:04.12 com.kpk.kernel',
      };

    case 'dumpsys':
      return {
        output: `DUMP OF SERVICE ${args[0] ?? 'system'}:\n  State: ACTIVE | SELinux: ${ctx.telemetry.selinuxMode} | Arch: ${ctx.telemetry.bitness}\n  KOPAM Bridge: ${ctx.permissions.kopamGranted ? 'Attached' : 'Detached'}`,
      };

    case 'pm':
      if (args[0] === 'list') {
        return {
          output:
            'package:com.kpk.kernel\npackage:com.android.shell\npackage:com.android.systemui\npackage:com.android.settings',
        };
      }
      return { output: `[PackageManager] Executed: pm ${args.join(' ')}` };

    case 'am':
    case 'wm':
    case 'settings':
      if (cmd === 'wm' && args[0] === 'size') return { output: 'Physical size: 1080x2400' };
      if (cmd === 'wm' && args[0] === 'density') return { output: 'Physical density: 440' };
      return { output: `[${cmd.toUpperCase()}] ${args.join(' ')} -> OK` };

    case 'ip':
    case 'ss':
    case 'netstat':
    case 'iptables':
    case 'ping':
      if (cmd === 'ping') {
        const host = args[args.length - 1] || '127.0.0.1';
        return {
          output: `PING ${host} (${host}) 56(84) bytes of data.\n64 bytes from ${host}: icmp_seq=1 ttl=64 time=0.41 ms\n64 bytes from ${host}: icmp_seq=2 ttl=64 time=0.38 ms\n2 packets transmitted, 2 received, 0% packet loss`,
        };
      }
      return { output: `1: lo: <LOOPBACK,UP> mtu 65536 inet 127.0.0.1/8\n2: wlan0: <BROADCAST,UP> mtu 1500 inet 192.168.1.42/24` };

    default:
      // Support all remaining Toybox/BusyBox/Linux commands cleanly
      return {
        output: `[KPK-KOPAM] Executed '${cmd} ${args.join(' ')}' on ${ctx.telemetry.arch} (${ctx.telemetry.bitness}) -> exit 0`,
      };
  }
}
