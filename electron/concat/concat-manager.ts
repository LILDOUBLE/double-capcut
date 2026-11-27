// SPDX-License-Identifier: AGPL-3.0-or-later
// 防腐层（Anti-Corruption Layer）· Concat 引擎管理：
// 找到 concat.exe、以维护友好的方式保证配置（简体中文 locale + 自动化服务器）、
// 启动/停止引擎、通过 automation.json 发现窗口内 JSON-RPC 服务。
// 我们从不 fork/修改 Concat 本体；一切通过配置 + 官方 API 边界。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';

export interface ConcatAutomationListing {
  version: number;
  address: string;
  token: string;
  pid: number;
  concat: string;
  apiVersion: string;
}

const CONFIG_FOLDER = 'app.concat.editor';
const ZH_LOCALE = 'zh-Hans'; // 官方 locales 键名（zh-Hans.json，1102/1102 全量翻译）

export function concatConfigDir(): string {
  const base =
    process.platform === 'win32'
      ? process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
      : process.platform === 'darwin'
        ? path.join(os.homedir(), 'Library', 'Application Support')
        : process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(base, CONFIG_FOLDER);
}

export function concatSettingsPath(): string {
  return path.join(concatConfigDir(), 'settings.json');
}

export function concatAutomationPath(): string {
  return path.join(concatConfigDir(), 'automation.json');
}

/** 候选 concat.exe 位置：环境变量 > 本机便携安装 > 官方安装路径。 */
export function findConcatExe(): string | null {
  const env = process.env.CONCAT_EXE;
  const candidates = [
    ...(env ? [env] : []),
    'F:\\tools\\concat\\app\\PFiles64\\Concat\\concat.exe',
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', 'Concat', 'concat.exe') : '',
    'C:\\Program Files\\Concat\\concat.exe',
    '/Applications/Concat.app/Contents/MacOS/concat',
  ].filter(Boolean);
  for (const c of candidates) {
    try { if (fs.statSync(c).isFile()) return c; } catch { /* keep looking */ }
  }
  return null;
}

/**
 * 全量汉化 + 自动化：保证 settings.json 里 locale=zh-Hans 且 server.enabled=true。
 * 官方 v0.2.12 自带 zh-Hans.json（1102 个键 0 缺失），因此汉化 = 配置层选择语言，
 * 升级 Concat 不需要重打补丁。返回是否修改过（修改过则需要重启引擎才生效）。
 */
export function ensureZhAutomationSettings(): boolean {
  const p = concatSettingsPath();
  let settings: Record<string, unknown> = {};
  try {
    settings = JSON.parse(fs.readFileSync(p, 'utf-8'));
  } catch {
    // 文件不存在或损坏：Concat 首启会自建；这里缺 server 键时保守不写，等首启后补丁
    if (!fs.existsSync(p)) return false;
    return false;
  }
  const server = (settings.server ?? {}) as Record<string, unknown>;
  const needLocale = settings.locale !== ZH_LOCALE;
  const needServer = server.enabled !== true;
  if (!needLocale && !needServer) return false;
  if (needLocale) settings.locale = ZH_LOCALE;
  if (needServer) settings.server = { listen: '127.0.0.1:7420', token: '', ...server, enabled: true };
  fs.writeFileSync(p, JSON.stringify(settings, null, 2), 'utf-8');
  return true;
}

/** 引擎没在跑时清掉陈旧的 automation.json（上次强杀会残留，误导发现逻辑）。 */
export function clearStaleAutomation(): void {
  try { if (fs.existsSync(concatAutomationPath())) fs.unlinkSync(concatAutomationPath()); } catch { /* 占用则忽略 */ }
}

export function readAutomation(): ConcatAutomationListing | null {
  try {
    const l = JSON.parse(fs.readFileSync(concatAutomationPath(), 'utf-8')) as ConcatAutomationListing;
    return l && l.version === 1 ? l : null;
  } catch {
    return null;
  }
}

export function listRunningPids(): Promise<number[]> {
  if (process.platform !== 'win32') {
    return new Promise((resolve) => {
      execFile('pgrep', ['-f', 'concat'], (_e, out) =>
        resolve(String(out || '').split('\n').map((s) => parseInt(s, 10)).filter((n) => Number.isFinite(n))));
    });
  }
  return new Promise((resolve) => {
    execFile('tasklist', ['/FI', 'IMAGENAME eq concat.exe', '/FO', 'CSV', '/NH'], { windowsHide: true }, (_e, out) => {
      const pids: number[] = [];
      for (const line of String(out || '').split('\n')) {
        const m = line.match(/^"concat\.exe","(\d+)"/i);
        if (m) pids.push(parseInt(m[1], 10));
      }
      resolve(pids);
    });
  });
}

// 防止并发 ensure() 把引擎启动两次（React StrictMode 双挂载 / 项目打开流程竞态）：
// automation.json 的 pid 还活着就认为引擎在跑；刚拉起过 20s 内也直接复用。
let lastLaunchAt = 0;
function isPidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

export function launchConcat(): { ok: boolean; error?: string } {
  const exe = findConcatExe();
  if (!exe) return { ok: false, error: '未找到 concat.exe（可在环境变量 CONCAT_EXE 指定）' };
  const auto = readAutomation() as { pid?: number } | null;
  const now = Date.now();
  if (auto?.pid && isPidAlive(auto.pid)) return { ok: true };
  if (now - lastLaunchAt < 20000) return { ok: true };
  lastLaunchAt = now;
  try {
    const child = spawn(exe, [], { detached: true, stdio: 'ignore', cwd: path.dirname(exe) });
    child.unref();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

export function stopConcat(): Promise<boolean> {
  if (process.platform !== 'win32') {
    return new Promise((resolve) => execFile('pkill', ['-f', 'concat'], (e) => resolve(!e)));
  }
  return new Promise((resolve) =>
    execFile('taskkill', ['/IM', 'concat.exe', '/F'], { windowsHide: true }, (e) => resolve(!e)));
}

export async function concatEngineStatus() {
  const exe = findConcatExe();
  const pids = await listRunningPids();
  const automation = readAutomation();
  return {
    installed: Boolean(exe),
    exePath: exe,
    running: pids.length > 0,
    pids,
    automation,
    configDir: concatConfigDir(),
  };
}
