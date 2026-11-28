// SPDX-License-Identifier: AGPL-3.0-or-later
// GUI 驱动客户端：常驻 python（uiautomation + mouse_event）驱动引擎 欢迎页/编辑器 切换。
// 为什么不用 RPC：RPC 远程打开的项目 GUI 不进编辑器；为什么不用 SendInput：ToDesk 虚拟屏注入被吞。
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

type Pending = { resolve: (v: { id?: number; result?: unknown; error?: string }) => void; timer: NodeJS.Timeout };
let proc: ChildProcessWithoutNullStreams | null = null;
let seq = 0;
let buf = '';
let starting: Promise<boolean> | null = null;
const pending = new Map<number, Pending>();

function scriptPath(): string {
  return process.env.DF_UIA_SCRIPT || path.join(app.getAppPath(), 'electron', 'concat', 'uia-host.py');
}
function pythonCandidates(): string[] {
  const list = [process.env.DF_PYTHON, 'F:\\Hermes\\venv\\Scripts\\python.exe', 'python'].filter(Boolean) as string[];
  return list.filter((c, i) => list.indexOf(c) === i);
}

function onData(d: Buffer | string): void {
  buf += String(d);
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    try {
      const msg = JSON.parse(line) as { id?: number };
      if (msg.id != null) {
        const pe = pending.get(msg.id);
        if (pe) { pending.delete(msg.id); clearTimeout(pe.timer); pe.resolve(msg); }
      }
    } catch { /* 忽略非 JSON 行 */ }
  }
}

async function startOnce(): Promise<boolean> {
  const script = scriptPath();
  if (!fs.existsSync(script)) return false;
  for (const py of pythonCandidates()) {
    try {
      const p = spawn(py, [script], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      const ok = await new Promise<boolean>((resolve) => {
        let settled = false;
        const t = setTimeout(() => { if (!settled) { settled = true; try { p.kill(); } catch { /* noop */ } resolve(false); } }, 15_000);
        p.stdout?.on('data', (d) => {
          if (!settled && String(d).includes('pong')) { settled = true; clearTimeout(t); resolve(true); }
        });
        p.on('error', () => { if (!settled) { settled = true; clearTimeout(t); resolve(false); } });
        p.stdin?.write(JSON.stringify({ id: 0, op: 'ping' }) + '\n');
      });
      if (ok) {
        proc = p;
        p.stdout?.on('data', onData);
        p.stderr?.on('data', (d) => console.log('[uia-host]', String(d).trim()));
        p.on('exit', () => {
          proc = null;
          for (const [, pe] of pending) { clearTimeout(pe.timer); pe.resolve({ error: 'UIA 驱动进程退出' }); }
          pending.clear();
        });
        return true;
      }
    } catch { /* 试下一个 python */ }
  }
  return false;
}

async function ensure(): Promise<boolean> {
  if (proc) return true;
  if (!starting) starting = startOnce().finally(() => { starting = null; });
  return starting;
}

export interface UiaResult { ok: boolean; result?: unknown; error?: string }

export async function uiaRequest(op: string, extra: Record<string, unknown> = {}, timeoutMs = 30_000): Promise<UiaResult> {
  if (!(await ensure())) {
    return { ok: false, error: 'UIA 驱动不可用（需要 Python 且 pip install uiautomation，或设 DF_PYTHON 指向已装环境）' };
  }
  const id = ++seq;
  const msg = await new Promise<{ id?: number; result?: unknown; error?: string }>((resolve) => {
    const timer = setTimeout(() => { pending.delete(id); resolve({ error: 'UIA 调用超时' }); }, timeoutMs);
    pending.set(id, { resolve, timer });
    proc?.stdin.write(JSON.stringify({ id, op, ...extra }) + '\n');
  });
  return msg.error ? { ok: false, error: msg.error } : { ok: true, result: msg.result };
}

export function uiaStop(): void {
  try { proc?.kill(); } catch { /* noop */ }
  proc = null;
}
