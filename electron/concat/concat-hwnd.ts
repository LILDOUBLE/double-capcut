// SPDX-License-Identifier: AGPL-3.0-only
// 窗口级对接（Owner 窗口方案）：不再 SetParent 成 WS_CHILD（winit/GPUI 对
// 子窗口模式的 WM_SIZE/焦点路由支持差，实测会塌成 0x0、点击失灵），而是把
// Concat 保持为顶层窗口，仅去掉 OS 边框，并用 GWLP_HWNDPARENT 把 Electron
// 主窗口设为它的 Owner —— 系统保证它永远盖在主窗口上、随主窗口最小化而隐藏、
// 键盘焦点/输入法/WM_SIZE 全部走原生路径。位置由我们按编辑区矩形跟随。
// 退出/切页时清 Owner、恢复样式，Concat 变回普通独立窗口。
import type { BrowserWindow } from 'electron';
import { screen } from 'electron';
import koffi from 'koffi';

import { listRunningPids, readAutomation } from './concat-manager.js';

const user32 = koffi.load('user32.dll');
const FindWindowExW = user32.func('void* FindWindowExW(void*, void*, str16, str16)');
const GetWindowThreadProcessId = user32.func('uint32_t GetWindowThreadProcessId(void*, uint32_t*)');
const GetWindowLongPtrW = user32.func('intptr_t GetWindowLongPtrW(void*, int)');
const SetWindowLongPtrW = user32.func('intptr_t SetWindowLongPtrW(void*, int, intptr_t)');
const MoveWindowW = user32.func('bool MoveWindow(void*, int, int, int, int, bool)');
const ShowWindowW = user32.func('bool ShowWindow(void*, int)');
const IsZoomedW = user32.func('bool IsZoomed(void*)');
const IsIconicW = user32.func('bool IsIconic(void*)');
const SetWindowPosW = user32.func('bool SetWindowPos(void*, void*, int, int, int, int, uint32_t)');
const GetAncestorW = user32.func('void* GetAncestor(void*, uint32_t)');
const IsWindowW = user32.func('bool IsWindow(void*)');

const GWLP_HWNDPARENT = -8;
const GWL_STYLE = -16;
const GWL_EXSTYLE = -20;
const WS_CAPTION = 0x00c00000;
const WS_DLGFRAME = 0x00400000;
const WS_THICKFRAME = 0x00040000;
const WS_MINIMIZEBOX = 0x00020000;
const WS_MAXIMIZEBOX = 0x00010000;
const WS_SYSMENU = 0x00080000;
const WS_BORDER = 0x00800000;
const WS_EX_APPWINDOW = 0x00040000;
const WS_EX_TOOLWINDOW = 0x00000200;
const WS_VISIBLE = 0x10000000;
const SW_RESTORE = 9;
const SW_SHOWNOACTIVATE = 4;
const SWP_NOMOVE = 0x0002;
const SWP_NOSIZE = 0x0001;
const SWP_NOZORDER = 0x0004;
const SWP_NOACTIVATE = 0x0010;
const SWP_FRAMECHANGED = 0x0020;

export interface EmbedRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Docked {
  hwnd: unknown;
  style: number;
  exStyle: number;
  wasZoomed: boolean;
}

let docked: Docked | null = null;
let lastRect: EmbedRect | null = null;
let lastViewport: { width: number; height: number } | null = null;
let followWin: BrowserWindow | null = null;
let followCleanup: (() => void) | null = null;

function pidOf(hwnd: unknown): number {
  const out = new Uint32Array(1);
  GetWindowThreadProcessId(hwnd, out as unknown as number);
  return out[0];
}

/** 找到 Concat 顶层窗口（标题 "Concat"，pid 属于 automation.json 记录的进程）。 */
export function findConcatWindow(): unknown | null {
  const listing = readAutomation();
  const pids = new Set<number>();
  if (listing) pids.add(listing.pid);
  let prev: unknown = null;
  const candidates: unknown[] = [];
  for (;;) {
    const h = FindWindowExW(null, prev, null, 'Concat');
    if (!h) break;
    candidates.push(h);
    prev = h;
  }
  if (candidates.length === 0) return null;
  for (const h of candidates) {
    if (pids.size > 0 && !pids.has(pidOf(h))) continue;
    return h;
  }
  return candidates.length === 1 ? candidates[0] : null;
}

function ownerAddress(win: BrowserWindow): number {
  const buf = win.getNativeWindowHandle();
  const ptr = koffi.decode(buf, 'void*');
  try {
    return Number(koffi.address(ptr));
  } catch {
    return Number(ptr);
  }
}

/**
 * 自标定映射：渲染进程矩形是 CSS 像素（原点=web 视口左上角），主进程算出
 * web 内容区的物理像素矩形；用两者宽高之比标定实际 scale（不猜 DPR/缩放），
 * 再把 CSS 矩形映射到屏幕物理坐标（顶层窗口 MoveWindow 用屏幕坐标）。
 */
function toScreenPhys(win: BrowserWindow, rect: EmbedRect, viewport?: { width: number; height: number }): EmbedRect {
  const c = win.getContentBounds();
  const d = screen.getDisplayMatching(c);
  const sf = d.scaleFactor;
  const contentPhys = {
    x: Math.round(d.bounds.x + (c.x - d.bounds.x) * sf),
    y: Math.round(d.bounds.y + (c.y - d.bounds.y) * sf),
    width: Math.max(1, Math.round(c.width * sf)),
    height: Math.max(1, Math.round(c.height * sf)),
  };
  const vw = viewport?.width || lastViewport?.width || 0;
  const vh = viewport?.height || lastViewport?.height || 0;
  let scaleX = vw > 0 ? contentPhys.width / vw : 1;
  let scaleY = vh > 0 ? contentPhys.height / vh : 1;
  if (!Number.isFinite(scaleX) || scaleX <= 0) scaleX = 1;
  if (!Number.isFinite(scaleY) || scaleY <= 0) scaleY = 1;
  return {
    x: contentPhys.x + Math.round(rect.x * scaleX),
    y: contentPhys.y + Math.round(rect.y * scaleY),
    width: Math.max(50, Math.round(rect.width * scaleX)),
    height: Math.max(50, Math.round(rect.height * scaleY)),
  };
}

function applyBounds(hwnd: unknown, win: BrowserWindow): void {
  if (!lastRect) return;
  const r = toScreenPhys(win, lastRect, lastViewport ?? undefined);
  MoveWindowW(hwnd, r.x, r.y, r.width, r.height, true);
  console.log('[concat-dock] phys=%j', r);
}

/** 主窗口移动/缩放/恢复时把 Concat 重新贴回编辑区。 */
function installFollow(win: BrowserWindow): void {
  if (followWin === win && followCleanup) return;
  removeFollow();
  const follow = () => {
    if (docked && !win.isDestroyed()) applyBounds(docked.hwnd, win);
  };
  const events: Array<'move' | 'resize' | 'restore' | 'show' | 'focus'> = ['move', 'resize', 'restore', 'show', 'focus'];
  for (const ev of events) win.on(ev, follow);
  followCleanup = () => {
    for (const ev of events) win.removeListener(ev, follow);
  };
  followWin = win;
}

function removeFollow(): void {
  if (followCleanup) followCleanup();
  followCleanup = null;
  followWin = null;
}

export async function concatEmbed(
  getWindow: () => BrowserWindow | null,
  rect: EmbedRect,
  viewport?: { width: number; height: number },
): Promise<{ ok: boolean; error?: string }> {
  if (process.platform !== 'win32') return { ok: false, error: '窗口对接目前支持 Windows' };
  const win = getWindow();
  if (!win || win.isDestroyed()) return { ok: false, error: '主窗口不存在' };
  void listRunningPids();
  // 引擎可能已退出又重启：句柄失效就丢弃旧的对接状态重新找窗口
  if (docked && !IsWindowW(docked.hwnd)) {
    removeFollow();
    docked = null;
    lastRect = null;
    lastViewport = null;
  }
  let hwnd: unknown = docked?.hwnd ?? null;
  if (!hwnd) {
    hwnd = findConcatWindow();
    if (!hwnd) return { ok: false, error: '没找到 Concat 窗口（引擎未启动？）' };
    const style = Number(GetWindowLongPtrW(hwnd, GWL_STYLE));
    const exStyle = Number(GetWindowLongPtrW(hwnd, GWL_EXSTYLE));
    const wasZoomed = IsZoomedW(hwnd);
    if (IsIconicW(hwnd) || wasZoomed) ShowWindowW(hwnd, SW_RESTORE);
    // 去 OS 边框（GPUI 自绘的窗口控制行保留，它是唯一菜单入口）
    const bareStyle = (style & ~(WS_CAPTION | WS_DLGFRAME | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU | WS_BORDER)) | WS_VISIBLE;
    SetWindowLongPtrW(hwnd, GWL_STYLE, bareStyle);
    SetWindowLongPtrW(hwnd, GWL_EXSTYLE, (exStyle & ~WS_EX_APPWINDOW) | WS_EX_TOOLWINDOW);
    SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, ownerAddress(win));
    SetWindowPosW(hwnd, null, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
    docked = { hwnd, style, exStyle, wasZoomed };
    installFollow(win);
  }
  lastRect = rect;
  if (viewport) lastViewport = viewport;
  applyBounds(hwnd, win);
  ShowWindowW(hwnd, SW_SHOWNOACTIVATE);
  return { ok: true };
}

export function concatSetBounds(
  getWindow: () => BrowserWindow | null,
  rect: EmbedRect,
  viewport?: { width: number; height: number },
): { ok: boolean } {
  const win = getWindow();
  if (!win || win.isDestroyed() || !docked) return { ok: false };
  lastRect = rect;
  if (viewport) lastViewport = viewport;
  applyBounds(docked.hwnd, win);
  return { ok: true };
}

export function concatDetach(): { ok: boolean; was: boolean } {
  if (!docked) return { ok: true, was: false };
  const { hwnd, style, exStyle } = docked;
  SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, 0);
  SetWindowLongPtrW(hwnd, GWL_STYLE, style | WS_VISIBLE);
  SetWindowLongPtrW(hwnd, GWL_EXSTYLE, exStyle);
  SetWindowPosW(hwnd, null, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
  removeFollow();
  docked = null;
  lastRect = null;
  lastViewport = null;
  return { ok: true, was: true };
}

export function concatIsEmbedded(): boolean {
  return docked !== null;
}
