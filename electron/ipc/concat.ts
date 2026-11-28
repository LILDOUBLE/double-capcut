// SPDX-License-Identifier: AGPL-3.0-or-later
// 防腐层 · IPC 边界：渲染进程只看到端口 API，不直接碰 Concat 的方言。
// 引擎选择遵循 Branch by Abstraction：剪辑页渲染哪个编辑器由 editor-engine 开关决定。
import { existsSync, mkdirSync } from 'fs';
import { BrowserWindow, ipcMain } from 'electron';
import type { EmbedRect } from '../concat/concat-hwnd.js';
import { concatDetach, concatEmbed, concatEngineKey, concatEngineShortcut, concatHideEngine, concatIsEmbedded, concatMenuClick, concatMenuNotch, concatSetBounds } from '../concat/concat-hwnd.js';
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
import { uiaRequest } from '../concat/uia-client.js';

let client: ConcatRpcClient | null = null;
let lastEngineProjectPath: string | null = null;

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
  ipcMain.handle('concat:hide', () => concatHideEngine());

  // DoubleFilm 项目 ↔ Concat 项目 一对一映射：DF-<projectId后6位>；此处只保证项目存在（RPC），
  // 实际进入编辑器由 concat:ui open（UIA 驱动 GUI 原生打开，RPC 远程打开不进编辑器）。
  ipcMain.handle('concat:ensureProject', async (_e, info: { projectId: string }) => {
    let lastErr = '';
    let out: { ok: boolean; path: string; name?: string; action?: string; error?: string } | null = null;
    for (let attempt = 0; attempt < 2 && !out; attempt++) {
      const c0 = await tryConnect();
      if (!c0) { lastErr = '引擎未就绪'; break; }
      const r = await doEnsureProject(c0, info.projectId);
      if (r.ok) out = r; else {
        lastErr = r.error ?? '';
        client?.close(); client = null; // 强制重连后重试一次
        await new Promise((res) => setTimeout(res, 600));
      }
    }
    if (out) {
      if (out.ok) lastEngineProjectPath = out.path;
      return out;
    }
    return { ok: false, error: lastErr };
  });
  async function doEnsureProject(c: ConcatRpcClient, projectId: string): Promise<{ ok: boolean; path: string; name?: string; action?: string; error?: string }> {
    // RPC 的 project.create 只能写在引擎可写区（用户主目录内），GUI 老项目在 F 盘不受影响（只读打开）。
    const root = process.env.CONCAT_PROJECT_DIR || `${process.env.USERPROFILE || 'C:\\Users\\1'}\\Documents\\ConcatProjects`;
    try { mkdirSync(root, { recursive: true }); } catch { /* 已存在 */ }
    const path = `${root}\\DF-${String(projectId).slice(-6)}`;
    const call = async (m: string, pr?: unknown) => {
      try { return { ok: true, result: await c.call(m, pr) }; }
      catch (e) { return { ok: false, error: String(e instanceof Error ? e.message : e) }; }
    };
    const name = `DF-${String(projectId).slice(-6)}`;
    if (lastEngineProjectPath && lastEngineProjectPath !== path) {
      // 只解 RPC 远程打开的锁；GUI 原生打开的项目由 UIA 驱动走「文件→关闭项目」。
      await call('project.close', { path: lastEngineProjectPath });
    }
    // 官方语义：project.list 是「本机最近打开」的 recents，会滚动淘汰——不能当存在性判据；
    // 项目=文件夹（含 concat.json），直接看盘。create 会顺带打开并占住项目（API 持锁，
    // GUI 点它会被「远程 API 打开」挡住），所以建完立刻 close 释放，让 GUI 能原生打开。
    if (existsSync(`${path}\\concat.json`)) return { ok: true, path, name, action: 'exists' };
    const cr = await call('project.create', { location: root, name });
    if (!cr.ok) return { ok: false, path, name, error: cr.error };
    await call('project.close', { path, save: true });
    return { ok: true, path, name, action: 'created' };
  }
  ipcMain.handle('concat:ui', async (_e, op: string, arg?: { name?: string }) => {
    if (op === 'open' && lastEngineProjectPath) {
      // 解锁：目标项目若曾被 RPC 远程打开，GUI 卡片点击会被「远程 API 打开」提示挡住。
      const c = await tryConnect();
      if (c) { try { await c.call('project.close', { path: lastEngineProjectPath }); } catch { /* 未开则报错可忽略 */ } }
    }
    const r = await uiaRequest(op, arg ?? {}, op === 'open' ? 60_000 : 15_000);
    if (op === 'open' && r.ok && (r.result as { ok?: boolean } | undefined)?.ok) {
      const nm = (r.result as { project?: string } | undefined)?.project ?? (arg?.name ?? '');
      if (nm) lastEngineProjectPath = `${String(process.env.CONCAT_PROJECT_DIR || `${process.env.USERPROFILE || 'C:\\Users\\1'}\\Documents\\ConcatProjects`)}\\${nm}`;
    }
    return r;
  });

  ipcMain.handle('concat:menu', async (_e, target: string) => {
    if (target === 'export') {
      // 导出=官方快捷键 Ctrl+E，由 Electron 主进程发（keybd 实测可达引擎；python 子进程发会丢）。
      // UIA 探针判开合：已开再点=Escape 关。sheet 在窗口内绘制，不受标题条裁剪影响。
      const isOpen = async (): Promise<boolean> => {
        try {
          const s = await uiaRequest('sheet', {}, 8000);
          return Boolean((s?.result as { open?: boolean } | undefined)?.open);
        } catch { return false; }
      };
      const wasOpen = await isOpen();
      await concatEngineShortcut(wasOpen ? 'escape' : 'export');
      for (let i = 0; i < 8; i++) {
        const now = await isOpen();
        if (now !== wasOpen) return { ok: true };
        await new Promise((res) => setTimeout(res, 250));
      }
      return { ok: false, error: wasOpen ? '导出面板未能关闭' : '导出面板未出现' };
    }
    // 先探当前哪个引擎菜单开着：同菜单再点=关；开着别的=切。探测失败就当没开直接开。
    let action: 'open' | 'close' | 'switch' = 'open';
    try {
      const st = await uiaRequest('menu', {}, 6000);
      const open = (st?.result as { open?: string } | null)?.open ?? null;
      if (open) action = open === target ? 'close' : 'switch';
    } catch { /* 探针失败：退回普通打开 */ }
    return concatMenuClick(target, action);
  });

  ipcMain.handle('concat:engineKey', (_e, combo: { vk: number; ctrl?: boolean; shift?: boolean; alt?: boolean }) =>
    concatEngineKey(combo),
  );
  ipcMain.handle('concat:menuNotch', (_e, rect: { x: number; y: number; w: number; h: number } | null) =>
    concatMenuNotch(rect),
  );
  // 无快捷键的菜单项：Alt 助记键开原生菜单（Electron 主进程发键）→ python host UIA 按名点击（鼠标通道 python 可达）。
  ipcMain.handle('concat:engineItem', async (_e, arg: { menu: string; label: string }) => {
    const openRes = await concatMenuClick(arg.menu, 'open');
    if (!openRes.ok) return openRes;
    await new Promise((r) => setTimeout(r, 380));
    let clicked = false;
    try {
      const r = await uiaRequest('clickname', { label: arg.label }, 8000);
      clicked = Boolean((r?.result as { ok?: boolean } | undefined)?.ok);
    } catch { /* fallthrough */ }
    if (!clicked) {
      await new Promise((r) => setTimeout(r, 250));
      await concatMenuClick(arg.menu, 'close'); // Esc 收尾，别把原生菜单晾着
    }
    return { ok: clicked, error: clicked ? undefined : `未找到菜单项：${arg.label}` };
  });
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

