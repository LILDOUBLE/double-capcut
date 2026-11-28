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
const PostMessageW_ = user32.func('bool PostMessageW(void*, uint32_t, uint32_t, int32_t)');
const SetCursorPosW = user32.func('bool SetCursorPos(int, int)');
const SendInputW = user32.func('uint32 SendInput(uint32, void*, int32)');
const MOUSEINPUT_S = koffi.struct('KMOUSEINPUT', { dx: 'long', dy: 'long', mouseData: 'uint32', dwFlags: 'uint32', time: 'uint32', dwExtraInfo: 'uint64' });
const MOUSEUNION_S = koffi.union('KMOUSEUNION', { mi: 'KMOUSEINPUT' });
const INPUT_S = koffi.struct('KINPUT', { type: 'uint32', i: 'KMOUSEUNION' });
const SetForegroundWindowW = user32.func('bool SetForegroundWindow(void*)');
const GetForegroundWindowW = user32.func('void* GetForegroundWindow()');
const KeybdEvW = user32.func('void keybd_event(uint8, uint8, uint32, void*)');
const GetSystemMetricsW = user32.func('int GetSystemMetrics(int)');
const MouseEvW = user32.func('void mouse_event(uint32, uint32, uint32, int32, void*)');
const SetWindowPosTop = (hwnd: unknown): void => { SetWindowPosW(hwnd, null, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010); };
const GetWindowW = user32.func('void* GetWindow(void*, uint32_t)');
const SetWindowRgnW = user32.func('int SetWindowRgn(void*, void*, bool)');
const GetWindowRgnBoxW = user32.func('int GetWindowRgnBox(void*, void*)');
const IsWindowVisibleW = user32.func('bool IsWindowVisible(void*)');
const gdi32 = koffi.load('gdi32.dll');
const CreateRectRgnW = gdi32.func('void* CreateRectRgn(int, int, int, int)');
const CombineRgnW = gdi32.func('int CombineRgn(void*, void*, void*, int)');
const SetRectRgnW = gdi32.func('bool SetRectRgn(void*, int, int, int, int)');
const DeleteObjectW = gdi32.func('bool DeleteObject(void*)');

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
const GW_OWNER = 4;
const GW_ENABLEDPOPUP = 7;
const WM_MOUSEMOVE = 0x0200;
const WM_LBUTTONDOWN = 0x0201;
const WM_LBUTTONUP = 0x0202;
const MK_LBUTTON = 0x0001;
// Concat(Slint) 自绘标题条：高 32 逻辑像素，含 文件/编辑/视图(左锚定) 与
// 导出/设置/—□✕(右锚定)。内嵌时用 SetWindowRgn 裁掉这条（渲染+点击都裁掉），
// 菜单入口搬进 DoubleFilm 应用栏，点击时临时解除裁剪再 PostMessage 转发。
const BAR_H_LOGICAL = 32;
const BAR_CLICK_Y = 16;
const MENU_CLICK_X: Record<string, number> = { file: 24, edit: 67, view: 112 };
const RIGHT_CLICK_X: Record<string, number> = { export: 178, settings: 114 };

export interface EmbedRect {
  x: number;
  y: number;
  width: number;
  height: number;
  /** 应用栏里第一个引擎菜单按钮的左缘（CSS 视口 x）。引擎窗口整体右移相应量，
      使其自绘菜单/下拉恰好出现在我们按钮的正下方。 */
  menuInset?: number;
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
let clipRgn: unknown = null;
let lastPhys: EmbedRect | null = null;
let lastScale = { x: 1, y: 1 };
let menuClickBusy = false;

/** 设置/解除引擎标题条裁剪。menuOpen=true 时整窗不裁（引擎菜单需要可见+可点）。 */
/** 真实注入一次左键点击（引擎对 PostMessage 送进来的鼠标消息不响应，必须 SendInput）。 */
function sleepSync(ms: number): void {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch { /* ignore */ }
}

// ToDesk/虚拟屏环境实测：SetCursorPos/SendInput 注入被吞（光标钉死 0,0，Slint 收不到点击），
// 而 mouse_event(MOUSEEVENTF_ABSOLUTE) 有效。坐标按主屏物理分辨率归一到 0..65535，
// 事件序列：ABS 移动 → 左键按下 → 左键抬起（按下/抬起沿用当前位置，不需要再带坐标）。
function sendClick(x: number, y: number): void {
  const pw = Math.max(1, GetSystemMetricsW(0));
  const ph = Math.max(1, GetSystemMetricsW(1));
  const nx = Math.max(0, Math.min(65535, Math.round((x * 65535) / pw)));
  const ny = Math.max(0, Math.min(65535, Math.round((y * 65535) / ph)));
  MouseEvW(0x8000 | 0x0001, nx, ny, 0, null); // MOVE | ABSOLUTE
  sleepSync(30);
  MouseEvW(0x8000 | 0x0002, nx, ny, 0, null); // LBUTTONDOWN | ABSOLUTE
  sleepSync(40);
  MouseEvW(0x8000 | 0x0004, nx, ny, 0, null); // LBUTTONUP | ABSOLUTE
  // 兜底：若用户后续需要系统光标跟随，不影响点击已送达的事实。
}

function clipTopPx(full = false): number {
  return full ? 0 : Math.max(1, Math.round(BAR_H_LOGICAL * lastScale.y));
}
function updateClip(hwnd: unknown, full = false, notchCx = Number.NaN): void {
  if (!lastPhys) return;
  // SetWindowRgn 之后区域句柄归窗口所有，不能再复用旧句柄（被系统清掉后 SetRectRgn 会失效），
  // 每次都用新区域对象并删除上一个。
  const prev = clipRgn;
  const top = clipTopPx(full);
  if (!full && Number.isFinite(notchCx)) {
    // 点击瞬间只露出点击点上方一个小缺口（引擎标题条在那里，需要可见+可点），
    // 避免整窗解除裁剪时整条引擎标题条（系统强调色浅蓝）横盖在应用栏上闪一下。
    const r1 = CreateRectRgnW(0, top, lastPhys.width + 8, lastPhys.height + 8);
    const r2 = CreateRectRgnW(notchCx - 60, 0, notchCx + 60, top + 2);
    const comb = CreateRectRgnW(0, 0, 1, 1);
    CombineRgnW(comb, r1, r2, 2); // RGN_OR
    DeleteObjectW(r1); DeleteObjectW(r2);
    clipRgn = comb;
  } else {
    clipRgn = CreateRectRgnW(0, top, lastPhys.width + 8, lastPhys.height + 8);
  }
  if (!full && menuNotch) {
    // 外壳 DOM 下拉打开时挖洞：原生引擎窗永远压在 Electron 页面上，不挖洞下拉会被整个盖住。
    const base = clipRgn;
    const hole = CreateRectRgnW(menuNotch.x, menuNotch.y, menuNotch.x + menuNotch.w, menuNotch.y + menuNotch.h);
    const comb = CreateRectRgnW(0, 0, 1, 1);
    CombineRgnW(comb, base, hole, 4); // RGN_DIFF
    DeleteObjectW(base); DeleteObjectW(hole);
    clipRgn = comb;
  }
  SetWindowRgnW(hwnd, clipRgn, true);
  if (prev) DeleteObjectW(prev);
}

// Slint 在窗口尺寸/状态变化时会把窗口区域重置回整窗（标题条重新露出、盖住应用栏），
// 看门狗轮询区域包围盒 top，被清就自愈重设。
let clipWatchdog: NodeJS.Timeout | null = null;
function startClipWatchdog(): void {
  if (clipWatchdog) return;
  clipWatchdog = setInterval(() => {
    if (!docked || !lastPhys) return;
    try {
      const box = koffi.alloc('int', 4);
      GetWindowRgnBoxW(docked.hwnd, box);
      const boxTop = (koffi.decode(box, 'int', 4) as unknown as number[])[1];
      const expected = menuClickBusy ? 0 : (menuNotch ? Math.min(clipTopPx(false), menuNotch.y) : clipTopPx(false));
      if (Math.abs(boxTop - expected) > 3) {
        console.log('[concat-dock] clip wiped, re-apply top=%d', expected);
        updateClip(docked.hwnd, menuClickBusy);
      }
    } catch (e) { console.log('[concat-dock] watchdog err %s', String(e)); }
  }, 500);
}
function stopClipWatchdog(): void {
  if (clipWatchdog) { clearInterval(clipWatchdog); clipWatchdog = null; }
}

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
  const prev = lastPhys;
  lastPhys = r;
  if (lastViewport && lastViewport.width > 0) lastScale.x = r.width / lastViewport.width;
  if (lastViewport && lastViewport.height > 0) lastScale.y = r.height / lastViewport.height;
  if (lastRect.menuInset) {
    // 引擎自绘菜单左缘≈16 逻辑px；把窗口右移到「文件」按钮下对齐（右缘不变）。
    const perCss = lastViewport && lastViewport.width > 0 ? r.width / lastViewport.width : 1;
    const off = Math.max(0, Math.round((lastRect.menuInset - 16) * perCss));
    r.x += off;
    r.width = Math.max(640, r.width - off);
  }
  MoveWindowW(hwnd, r.x, r.y, r.width, r.height, true);
  if (!prev || prev.width !== r.width || prev.height !== r.height) updateClip(hwnd);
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
  hookDisplayMetrics();
  startClipWatchdog();
  lastRect = rect;
  if (viewport) lastViewport = viewport;
  applyBounds(hwnd, win);
  updateClip(hwnd);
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

/** 切出剪辑页：只隐藏引擎窗口（保持内嵌状态），避免游离窗口盖住其它页面。 */
export function concatHideEngine(): { ok: boolean } {
  if (!docked) return { ok: false };
  ShowWindowW(docked.hwnd, 0); // SW_HIDE
  return { ok: true };
}

export function concatDetach(): { ok: boolean; was: boolean } {
  if (!docked) return { ok: true, was: false };
  const { hwnd, style, exStyle } = docked;
  SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, 0);
  SetWindowLongPtrW(hwnd, GWL_STYLE, style | WS_VISIBLE);
  SetWindowLongPtrW(hwnd, GWL_EXSTYLE, exStyle);
  SetWindowPosW(hwnd, null, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
  stopClipWatchdog();
  SetWindowRgnW(hwnd, null, true);
  if (clipRgn) { DeleteObjectW(clipRgn); clipRgn = null; }
  removeFollow();
  docked = null;
  lastRect = null;
  lastViewport = null;
  lastPhys = null;
  return { ok: true, was: true };
}

/**
 * 把应用栏上的引擎菜单/导出点击转发给 Concat：临时解除标题条裁剪（Slint 弹层
 * 需要它可见），PostMessage 模拟点击，等弹出窗口出现并关闭后恢复裁剪。
 */
let displayHooked = false;
function hookDisplayMetrics(): void {
  if (displayHooked) return;
  displayHooked = true;
  screen.on('display-metrics-changed', () => {
    if (docked && !docked.win.isDestroyed()) applyBounds(docked.hwnd, docked.win);
  });
}

// 引擎菜单用 Alt 助记键打开（实测 Alt+F/E/V 有效）：程序化鼠标注入到不了 Slint，
// 键盘 keybd_event 是已验证通道。action 由 UIA 探测的当前开合状态决定：
// 同一菜单再点=Esc 关；菜单开着点别的=Esc 后开新菜单（否则两个下拉会叠着）。导出是按钮，仍走点击。
const MENU_ALT_KEY: Record<string, string> = { file: 'F', edit: 'E', view: 'V' };

function keyTap(vk: number): void {
  KeybdEvW(vk, 0, 0, null);
  sleepSync(25);
  KeybdEvW(vk, 0, 0x0002, null);
}

/** 外壳下拉菜单的挖洞矩形（引擎窗本地物理 px）。null=恢复常规裁剪。 */
let menuNotch: { x: number; y: number; w: number; h: number } | null = null;
export function concatMenuNotch(cssRect: { x: number; y: number; w: number; h: number } | null): { ok: boolean } {
  menuNotch = cssRect && cssRect.w > 2 && cssRect.h > 2
    ? {
        // 渲染层给的 cssRect 已是「引擎窗本地 CSS 坐标」（y 已含藏进顶栏的 32px），只需按缩放转物理。
        x: Math.max(0, Math.round(cssRect.x * lastScale.x)),
        y: Math.max(0, Math.round(cssRect.y * lastScale.y)),
        w: Math.round(cssRect.w * lastScale.x),
        h: Math.round(cssRect.h * lastScale.y),
      }
    : null;
  if (docked) updateClip(docked.hwnd);
  return { ok: true };
}

/** 内嵌时引擎「导出」在标题条条带里（region 裁剪后点不进去）：
    open=true 在导出位开缺口（此时 python mouse_event 可达），open=false 恢复常规裁剪。 */
export function concatExportNotch(open: boolean): boolean {
  if (!docked || !lastPhys) return false;
  if (!open) { updateClip(docked.hwnd); return true; }
  const cx = Math.max(4, lastPhys.width - Math.round(RIGHT_CLICK_X.export * lastScale.x));
  updateClip(docked.hwnd, false, cx);
  return true;
}

/** 通用引擎快捷键（外壳菜单项动作通道）：抬起→前台→组合键。 */
export async function concatEngineKey(combo: { vk: number; ctrl?: boolean; shift?: boolean; alt?: boolean }): Promise<{ ok: boolean; error?: string }> {
  const hwnd = docked?.hwnd ?? findConcatWindow();
  if (!hwnd) return { ok: false, error: '未找到引擎窗口' };
  SetWindowPosTop(hwnd);
  SetForegroundWindowW(hwnd);
  await new Promise((r) => setTimeout(r, 60));
  if (combo.ctrl) KeybdEvW(0x11, 0, 0, null);
  if (combo.shift) KeybdEvW(0x10, 0, 0, null);
  if (combo.alt) KeybdEvW(0x12, 0, 0, null);
  sleepSync(25);
  KeybdEvW(combo.vk, 0, 0, null);
  sleepSync(25);
  KeybdEvW(combo.vk, 0, 0x0002, null);
  sleepSync(25);
  if (combo.alt) KeybdEvW(0x12, 0, 0x0002, null);
  if (combo.shift) KeybdEvW(0x10, 0, 0x0002, null);
  if (combo.ctrl) KeybdEvW(0x11, 0, 0x0002, null);
  return { ok: true };
}

/** 引擎快捷键通道（keybd_event 从 Electron 主进程实测可达 Slint，python 子进程不可达）：
    导出=Ctrl+E（官方快捷键），开合由 UIA sheet 探针在 ipc 层判定后选择动作。 */
export async function concatEngineShortcut(kind: 'export' | 'escape'): Promise<{ ok: boolean }> {
  const hwnd = docked?.hwnd ?? findConcatWindow();
  if (!hwnd) return { ok: false };
  SetWindowPosTop(hwnd);
  SetForegroundWindowW(hwnd);
  await new Promise((r) => setTimeout(r, 60));
  if (kind === 'export') {
    KeybdEvW(0x11, 0, 0, null); // Ctrl down
    sleepSync(25);
    KeybdEvW(0x45, 0, 0, null); // E down
    sleepSync(25);
    KeybdEvW(0x45, 0, 0x0002, null);
    sleepSync(25);
    KeybdEvW(0x11, 0, 0x0002, null); // Ctrl up
  } else {
    keyTap(0x1b);
  }
  await new Promise((r) => setTimeout(r, 120));
  console.log(`[concat-dock] engineShortcut ${kind} fg=${GetForegroundWindowW() === hwnd}`);
  return { ok: true };
}

export async function concatMenuClick(
  target: string,
  action: 'open' | 'close' | 'switch' = 'open',
): Promise<{ ok: boolean; error?: string }> {
  const altKey = MENU_ALT_KEY[target];
  const hwnd = docked?.hwnd ?? findConcatWindow();
  if (altKey && hwnd) {
    SetWindowPosTop(hwnd);
    SetForegroundWindowW(hwnd);
    await new Promise((r) => setTimeout(r, 50));
    if (action !== 'open') keyTap(0x1b); // Esc
    if (action === 'close') {
      console.log(`[concat-dock] menuEsc ${target} (was open)`);
      return { ok: true };
    }
    await new Promise((r) => setTimeout(r, 90));
    const vk = altKey.charCodeAt(0);
    KeybdEvW(0x12, 0, 0, null); // Alt down
    sleepSync(25);
    KeybdEvW(vk, 0, 0, null);
    sleepSync(25);
    KeybdEvW(vk, 0, 0x0002, null);
    sleepSync(25);
    KeybdEvW(0x12, 0, 0x0002, null); // Alt up
    console.log(`[concat-dock] menuAlt ${target}=${altKey} action=${action} fg=${GetForegroundWindowW() === hwnd}`);
    await new Promise((r) => setTimeout(r, 120));
    return { ok: true };
  }
  if (!docked || !lastPhys || menuClickBusy) return { ok: false, error: `未内嵌或忙(docked=${!!docked} phys=${!!lastPhys} busy=${menuClickBusy})` };
  const clickHwnd = docked.hwnd;
  const t = MENU_CLICK_X[target];
  const rt = RIGHT_CLICK_X[target];
  if (t === undefined && rt === undefined) return { ok: false, error: `未知菜单目标 ${target}` };
  const cx = t !== undefined ? Math.round(t * lastScale.x) : Math.max(4, lastPhys.width - Math.round(rt * lastScale.x));
  const cy = Math.round(BAR_CLICK_Y * lastScale.y);
  menuClickBusy = true;
  console.log(`[concat-dock] menuClick ${target} cx=${cx} cy=${cy} phys=${JSON.stringify(lastPhys)}`);
  try {
    updateClip(clickHwnd, false, cx);
    SetWindowPosTop(clickHwnd);
    SetForegroundWindowW(clickHwnd);
    await new Promise((r) => setTimeout(r, 80));
    // Slint 会吞「非活动窗口的第一击」（用户上一击在 Electron 顶栏，引擎必然失活）。
    // 若仍未激活，先在标题条空白处点一发「激活击」，再点真正的菜单项。
    if (GetForegroundWindowW() !== clickHwnd) {
      const blank = lastPhys.x + Math.round(lastPhys.width * 0.7);
      sendClick(blank, lastPhys.y + cy);
      console.log(`[concat-dock] activation click (fg was ${GetForegroundWindowW()})`);
      await new Promise((r) => setTimeout(r, 150));
    }
    sendClick(lastPhys.x + cx, lastPhys.y + cy);
    console.log(`[concat-dock] sendClick done at (${lastPhys.x + cx},${lastPhys.y + cy}) fg=${GetForegroundWindowW() === clickHwnd}`);
    // Slint 的下拉是窗口内绘制（OS 层探测不到），且弹窗顶边在裁剪线以下、
    // 重裁后依然可见可点（实测）。所以解裁只保持极短窗口让点击落到引擎标题条，
    // 避免引擎标题条闪回"原位置"太久。
    await new Promise((r) => setTimeout(r, 180));
  } finally {
    if (docked) updateClip(docked.hwnd);
    menuClickBusy = false;
  }
  return { ok: true };
}

export function concatIsEmbedded(): boolean {
  return docked !== null;
}
