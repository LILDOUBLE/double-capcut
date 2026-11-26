// SPDX-License-Identifier: AGPL-3.0-or-later
// 窗口级内嵌：把 Concat 的原生窗口（GPUI/D3D）通过 Win32 SetParent 挂进
// Electron 主窗口的客户区，成为"一个软件"。用 koffi（N-API，预编译，
// Node 与 Electron ABI 均可直接用），不 fork、不改 Concat 本体。
// 退出/切页时 SetParent(null) 并恢复样式，Concat 变回独立窗口。
import type { BrowserWindow, WebContentsView } from 'electron';
import { screen, View } from 'electron';
import koffi from 'koffi';

import { listRunningPids, readAutomation } from './concat-manager.js';

const user32 = koffi.load('user32.dll');
const FindWindowExW = user32.func('void* FindWindowExW(void*, void*, str16, str16)');
const GetWindowThreadProcessId = user32.func('uint32_t GetWindowThreadProcessId(void*, uint32_t*)');
const SetParentW = user32.func('void* SetParent(void*, void*)');
const GetWindowLongPtrW = user32.func('intptr_t GetWindowLongPtrW(void*, int)');
const SetWindowLongPtrW = user32.func('intptr_t SetWindowLongPtrW(void*, int, intptr_t)');
const MoveWindowW = user32.func('bool MoveWindow(void*, int, int, int, int, bool)');
const ShowWindowW = user32.func('bool ShowWindow(void*, int)');
const IsZoomedW = user32.func('bool IsZoomed(void*)');
const IsIconicW = user32.func('bool IsIconic(void*)');
const SetWindowPosW = user32.func('bool SetWindowPos(void*, void*, int, int, int, int, uint32_t)');
const GetParentW = user32.func('void* GetParent(void*)');
const EnumWindowsProc = koffi.proto('bool __stdcall EnumWindowsProc(void* hwnd, void* lparam)');
const EnumChildWindows = user32.func('bool EnumChildWindows(void*, EnumWindowsProc*, void*)');
// RECT/POINT 用 Buffer 传递（RECT=4×i32, POINT=2×i32），免 koffi struct 注册
const GetWindowRectW = user32.func('bool GetWindowRect(void*, void*)');
const ScreenToClientW = user32.func('bool ScreenToClient(void*, void*)');

const GWL_STYLE = -16;
const GWL_EXSTYLE = -20;
const WS_POPUP = 0x80000000;
const WS_CHILD = 0x40000000;
const WS_VISIBLE = 0x10000000;
const WS_CAPTION = 0x00c00000;
const WS_THICKFRAME = 0x00040000;
const WS_MINIMIZEBOX = 0x00020000;
const WS_MAXIMIZEBOX = 0x00010000;
const WS_SYSMENU = 0x00080000;
const WS_BORDER = 0x00800000;
const WS_EX_APPWINDOW = 0x00040000;
const SW_RESTORE = 9;
const SW_SHOW = 5;
const SW_MAXIMIZE = 3;
const SWP_NOMOVE = 0x0002;
const SWP_NOSIZE = 0x0001;
const SWP_NOZORDER = 0x0004;
const SWP_FRAMECHANGED = 0x0020;

export interface EmbedRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Embedded {
  hwnd: unknown;
  style: number;
  exStyle: number;
  wasZoomed: boolean;
}

let embedded: Embedded | null = null;
let lastRect: EmbedRect | null = null;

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

function electronHwnd(win: BrowserWindow): unknown {
  const buf = win.getNativeWindowHandle();
  return koffi.decode(buf, 'void*');
}

/**
 * CSS 像素（页面视口坐标，原点=web 内容左上）→ 父窗口客户区物理像素。
 * 有窗口边框时（Windows 约 8px）加回边框偏移；无边框（我们的 frame:false）为 0。
 */
function toParentPhys(win: BrowserWindow, rect: EmbedRect): EmbedRect {
  const sf = screen.getDisplayMatching(win.getBounds()).scaleFactor;
  const b = win.getBounds();
  const c = win.getContentBounds();
  const borderX = Math.round((b.width - c.width) / 2);
  const borderY = Math.max(0, Math.round(b.height - c.height - borderX));
  return {
    x: Math.round(rect.x * sf) + borderX,
    y: Math.round(rect.y * sf) + borderY,
    width: Math.max(1, Math.round(rect.width * sf)),
    height: Math.max(1, Math.round(rect.height * sf)),
  };
}

/**
 * 移动外层并把内部真实子窗口（GPUI 渲染表面）按比例一起缩放：
 * SetParent 只搬外层，内部子窗口收不到 WM_SIZE → 内容错位/留黑。
 */
function reposition(hwnd: unknown, r: EmbedRect): void {
  // 1) 量"当前"外层与子窗口几何（resize 前）
  const cur = Buffer.alloc(16);
  const hadCur = GetWindowRectW(hwnd, cur);
  const ow = cur.readInt32LE(8) - cur.readInt32LE(0);
  const oh = cur.readInt32LE(12) - cur.readInt32LE(4);
  interface ChildGeom { hwnd: unknown; x: number; y: number; w: number; h: number }
  const children: ChildGeom[] = [];
  if (hadCur && ow > 0 && oh > 0) {
    EnumChildWindows(hwnd, (child: unknown) => {
      try {
        const c = Buffer.alloc(16);
        if (!GetWindowRectW(child, c)) return true;
        const tl = Buffer.alloc(8); tl.writeInt32LE(c.readInt32LE(0), 0); tl.writeInt32LE(c.readInt32LE(4), 4);
        const br = Buffer.alloc(8); br.writeInt32LE(c.readInt32LE(8), 0); br.writeInt32LE(c.readInt32LE(12), 4);
        ScreenToClientW(hwnd, tl);
        ScreenToClientW(hwnd, br);
        children.push({ hwnd: child, x: tl.readInt32LE(0), y: tl.readInt32LE(4), w: br.readInt32LE(0) - tl.readInt32LE(0), h: br.readInt32LE(4) - tl.readInt32LE(4) });
      } catch { /* 忽略单个失败 */ }
      return true;
    }, null);
  }
  // 2) 外层先到位
  MoveWindowW(hwnd, r.x, r.y, r.width, r.height, true);
  SetWindowPosW(hwnd, null, r.x, r.y, r.width, r.height, SWP_NOZORDER | SWP_FRAMECHANGED);
  // 3) 子窗口按 old→new 比例映射（GPUI 内容子窗口是全窗式，比例映射即可）
  if (children.length > 0 && ow > 0 && oh > 0) {
    const sx = r.width / ow;
    const sy = r.height / oh;
    for (const c of children) {
      MoveWindowW(c.hwnd, Math.round(c.x * sx), Math.round(c.y * sy), Math.max(1, Math.round(c.w * sx)), Math.max(1, Math.round(c.h * sy)), true);
    }
  }
}

let holeView: WebContentsView | null = null;
let holeWin: BrowserWindow | null = null;

/** 给内嵌的 GPU 表面让位：在矩形处挂一个带子窗口的透明原生 View（挖洞）。 */
function ensureHole(win: BrowserWindow, rect: EmbedRect, phys: EmbedRect): void {
  if (!holeView || holeWin !== win) {
    holeView = new View({
      backgroundColor: '#00000000',
      windowNames: { hasShadow: false, resizable: false },
    }) as unknown as WebContentsView;
    win.contentView.addChildView(holeView);
    holeWin = win;
  }
  const sf = screen.getDisplayMatching(win.getBounds()).scaleFactor;
  holeView.setBounds({
    x: Math.round(rect.x * sf) + (phys.x - Math.round(rect.x * sf)),
    y: Math.round(rect.y * sf) + (phys.y - Math.round(rect.y * sf)),
    width: phys.width,
    height: phys.height,
  });
  holeView.setBackgroundColor('#00000000');
}

function destroyHole(): void {
  if (holeView && holeWin && !holeWin.isDestroyed()) holeWin.contentView.removeChildView(holeView);
  holeView = null;
  holeWin = null;
}

// 已知限制：Electron 窗口拖动改变大小后，Concat(GPUI) 内部视口可能不随
// WM_SIZE 更新（表现为内容错位/留黑），点一次 Concat 标题区或「重连」可恢复；
// 最大化态是验证过的完美路径。TODO: resize 防抖后 detach+re-embed 兜底。
export async function concatEmbed(getWindow: () => BrowserWindow | null, rect: EmbedRect): Promise<{ ok: boolean; error?: string }> {
  if (process.platform !== 'win32') return { ok: false, error: '窗口内嵌目前支持 Windows' };
  const win = getWindow();
  if (!win || win.isDestroyed()) return { ok: false, error: '主窗口不存在' };
  void listRunningPids();
  let hwnd: unknown = embedded?.hwnd ?? null;
  if (!hwnd) {
    hwnd = findConcatWindow();
    if (!hwnd) return { ok: false, error: '没找到 Concat 窗口（引擎未启动？）' };
    const style = Number(GetWindowLongPtrW(hwnd, GWL_STYLE));
    const exStyle = Number(GetWindowLongPtrW(hwnd, GWL_EXSTYLE));
    const wasZoomed = IsZoomedW(hwnd);
    if (IsIconicW(hwnd)) ShowWindowW(hwnd, SW_RESTORE);
    SetParentW(hwnd, electronHwnd(win));
    const newStyle = (style & ~(WS_POPUP | WS_CAPTION | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU | WS_BORDER)) | WS_CHILD | WS_VISIBLE;
    SetWindowLongPtrW(hwnd, GWL_STYLE, newStyle);
    SetWindowLongPtrW(hwnd, GWL_EXSTYLE, exStyle & ~WS_EX_APPWINDOW);
    SetWindowPosW(hwnd, null, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_FRAMECHANGED);
    embedded = { hwnd, style, exStyle, wasZoomed };
  }
  const r = toParentPhys(win, rect);
  lastRect = rect;
  ensureHole(win, rect, r);
  reposition(hwnd, r);
  ShowWindowW(hwnd, SW_SHOW);
  console.log('[concat-embed] rect=%j phys=%j parentNow=%s', rect, r, GetParentW(hwnd) !== null);
  return { ok: true };
}

export function concatSetBounds(getWindow: () => BrowserWindow | null, rect: EmbedRect): { ok: boolean } {
  const win = getWindow();
  if (!win || win.isDestroyed() || !embedded) return { ok: false };
  const r = toParentPhys(win, rect);
  lastRect = rect;
  ensureHole(win, rect, r);
  reposition(embedded.hwnd, r);
  return { ok: true };
}

export function concatDetach(): { ok: boolean; was: boolean } {
  if (!embedded) return { ok: true, was: false };
  const { hwnd, style, exStyle, wasZoomed } = embedded;
  SetParentW(hwnd, null);
  SetWindowLongPtrW(hwnd, GWL_STYLE, style | WS_VISIBLE);
  SetWindowLongPtrW(hwnd, GWL_EXSTYLE, exStyle);
  SetWindowPosW(hwnd, null, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_FRAMECHANGED);
  ShowWindowW(hwnd, wasZoomed ? SW_MAXIMIZE : SW_RESTORE);
  destroyHole();
  embedded = null;
  return { ok: true, was: true };
}

export function concatIsEmbedded(): boolean {
  return embedded !== null;
}
