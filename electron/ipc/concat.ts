// SPDX-License-Identifier: AGPL-3.0-or-later
// 防腐层 · IPC 边界：渲染进程只看到端口 API，不直接碰 Concat 的方言。
// 引擎选择遵循 Branch by Abstraction：剪辑页渲染哪个编辑器由 editor-engine 开关决定。
import { BrowserWindow, ipcMain } from 'electron';
import type { EmbedRect } from '../concat/concat-hwnd.js';
import { concatDetach, concatEmbed, concatIsEmbedded, concatMenuClick, concatSetBounds } from '../concat/concat-hwnd.js';
import {
  clearStaleAutomation,
  concatEngineStatus,
  ensureZhAutomationSettings,
  findConcatExe,
  launchConcat,
  listRunningPids,
  readAutomation,
  stopConcat,
} from '../concat/concat-manager.js';
import { ConcatRpcClient } from '../concat/concat-rpc-client.js';

let client: ConcatRpcClient | null = null;

function broadcast(channel: string, payload: unknown): void {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send(channel, payload);
  }
}

async function tryConnect(): Promise<ConcatRpcClient | null> {
  if (client?.connected) return client;
  const listing = readAutomation();
  if (!listing) return null;
  const candidate = new ConcatRpcClient();
  candidate.onEvent = (e) => broadcast('concat:event', e);
  try {
    await candidate.connect(listing.address, listing.token);
    client = candidate;
    return client;
  } catch {
    candidate.close();
    return null;
  }
}

export function registerConcatHandlers(getWindow: () => BrowserWindow | null): void {
  ipcMain.handle('concat:status', async () => {
    const base = await concatEngineStatus();
    const connected = client?.connected ?? false;
    // 版本以 automation.json 为准（窗口服务写出，随构建走）
    return { ...base, connected, embedded: concatIsEmbedded(), version: base.automation?.concat ?? null, apiVersion: base.automation?.apiVersion ?? null };
  });

  // 保证配置（简体中文 + 自动化服务器）→ 必要时启动 → 等待 automation.json → 连接。
  ipcMain.handle('concat:ensure', async () => {
    if (!findConcatExe()) {
      return { ok: false, error: '未安装 Concat：请把 concat.exe 路径写入环境变量 CONCAT_EXE，或安装到默认位置' };
    }
    const patched = ensureZhAutomationSettings();
    const base = await concatEngineStatus();
    let launched = false;
    if (!base.running) {
      clearStaleAutomation(); // 上次强杀会留下陈旧 automation.json
      const r = launchConcat();
      if (!r.ok) return { ok: false, error: r.error };
      launched = true;
    } else if (patched) {
      // 配置改过而引擎已在跑：重启一次才能生效（locale/server 只在启动时读）
      concatDetach();
      await stopConcat();
      clearStaleAutomation();
      await new Promise((r) => setTimeout(r, 1200));
      launchConcat();
      launched = true;
    }
    // 轮询直到连上活着的服务器（automation.json 出现 + pid 存活 + TCP auth 通过），最多 25 秒
    const deadline = Date.now() + 25_000;
    for (;;) {
      const listing = readAutomation();
      if (listing) {
        const pids = await listRunningPids();
        if (pids.includes(listing.pid)) {
          if (client?.connected) client.close();
          client = null;
          const c = await tryConnect();
          if (c) return { ok: true, address: listing.address, concat: listing.concat, apiVersion: listing.apiVersion, launched };
        }
      }
      if (Date.now() >= deadline) break;
      await new Promise((r) => setTimeout(r, 700));
    }
    return {
      ok: false,
      error: launched
        ? 'Concat 已启动但自动化服务器未就绪：请在 Concat 设置 → 自动化 中打开「脚本与应用」'
        : '自动化服务器未就绪：请在 Concat 设置 → 自动化 中打开「脚本与应用」',
    };
  });

  ipcMain.handle('concat:call', async (_e, method: string, params?: unknown) => {
    const c = await tryConnect();
    if (!c) return { ok: false, error: 'Concat 引擎未就绪（窗口未开或自动化未开启）', method };
    try {
      const result = await c.call(method, params);
      return { ok: true, result, method };
    } catch (e) {
      return { ok: false, error: String(e instanceof Error ? e.message : e), method };
    }
  });

  ipcMain.handle('concat:embed', (_e, rect: EmbedRect, viewport?: { width: number; height: number }) => concatEmbed(getWindow, rect, viewport));
  ipcMain.handle('concat:setBounds', (_e, rect: EmbedRect, viewport?: { width: number; height: number }) => concatSetBounds(getWindow, rect, viewport));
  ipcMain.handle('concat:detach', () => concatDetach());
  ipcMain.handle('concat:menu', (_e, target: string) => concatMenuClick(target));

  ipcMain.handle('concat:launch', () => launchConcat());
  ipcMain.handle('concat:stop', async () => {
    concatDetach();
    client?.close();
    client = null;
    return { ok: await stopConcat() };
  });
}

export function stopConcatClient(): void {
  concatDetach();
  client?.close();
  client = null;
}
