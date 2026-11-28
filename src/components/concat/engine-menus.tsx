import { useEffect, useRef, useState } from 'react';

/**
 * 引擎菜单搬到外壳：下拉由 DOM 渲染（对齐顶栏按钮、零延迟），动作走接口执行——
 * 有官方快捷键的项用 keybd（Electron 主进程发键，实测可达 Slint）；
 * 无快捷键的项用 UIA 按名点击（Alt 打开原生菜单后 python host mouse_event 点条目）。
 * 条目清单来自引擎中文 locale 的 UIA 实测 dump（0.2.12）。
 * 下拉打开时主进程给引擎窗裁剪区挖洞（RGN_DIFF），否则 DOM 下拉会被原生引擎窗盖住。
 */

type EngineMenuId = 'file' | 'edit' | 'view';

interface EngineKeyCombo {
  vk: number;
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
}
interface EngineMenuItemDef {
  label: string;
  hint?: string;
  key?: EngineKeyCombo;
}
type EngineMenuRow = EngineMenuItemDef | null; // null = 分隔线

const VK = {
  B: 0x42, E: 0x45, F4: 0x73, I: 0x49, N: 0x4e, O: 0x4f,
  S: 0x53, W: 0x57, Z: 0x5a,
  COMMA: 0xbc, EQUALS: 0xbb, MINUS: 0xbd, DELETE: 0x2e,
  HOME: 0x24, END: 0x23, UP: 0x26, DOWN: 0x28,
} as const;

const MENUS: { id: EngineMenuId; label: string; rows: EngineMenuRow[] }[] = [
  {
    id: 'file',
    label: '文件',
    rows: [
      { label: '将所选项添加到时间线' },
      null,
      { label: '打开项目…', hint: 'Ctrl+O', key: { vk: VK.O, ctrl: true } },
      { label: '导入媒体…', hint: 'Ctrl+I', key: { vk: VK.I, ctrl: true } },
      { label: '保存', hint: 'Ctrl+S', key: { vk: VK.S, ctrl: true } },
      { label: '导出…', hint: 'Ctrl+E', key: { vk: VK.E, ctrl: true } },
      { label: '保存为模板…' },
      { label: '文字转语音…' },
      { label: '清除项目缓存' },
      null,
      { label: '设置…', hint: 'Ctrl+,', key: { vk: VK.COMMA, ctrl: true } },
      { label: '关闭项目', hint: 'Ctrl+W', key: { vk: VK.W, ctrl: true } },
      { label: '退出', hint: 'Alt+F4', key: { vk: VK.F4, alt: true } },
    ],
  },
  {
    id: 'edit',
    label: '编辑',
    rows: [
      { label: '撤销', hint: 'Ctrl+Z', key: { vk: VK.Z, ctrl: true } },
      { label: '重做', hint: 'Ctrl+Shift+Z', key: { vk: VK.Z, ctrl: true, shift: true } },
      null,
      { label: '在播放头处分割', hint: 'Ctrl+B', key: { vk: VK.B, ctrl: true } },
      { label: '删除片段', hint: 'Del', key: { vk: VK.DELETE } },
      null,
      // 开关项：外壳不显示勾选状态（那是原生菜单里的状态显示），点击=切换。
      { label: '吸附到边缘', hint: 'N', key: { vk: VK.N } },
      { label: '磁性时间线' },
      { label: '联动' },
    ],
  },
  {
    id: 'view',
    label: '视图',
    rows: [
      { label: '放大', hint: 'Ctrl+=', key: { vk: VK.EQUALS, ctrl: true } },
      { label: '缩小', hint: 'Ctrl+-', key: { vk: VK.MINUS, ctrl: true } },
      null,
      { label: '排序：添加时间' },
      { label: '排序：名称' },
      { label: '排序：类型' },
      null,
      { label: '跳到开头', hint: 'Home', key: { vk: VK.HOME } },
      { label: '跳到结尾', hint: 'End', key: { vk: VK.END } },
      { label: '跳到上一个剪辑点', hint: '↑', key: { vk: VK.UP } },
      { label: '跳到下一个剪辑点', hint: '↓', key: { vk: VK.DOWN } },
    ],
  },
];

type ConcatShell = {
  engineKey?: (combo: EngineKeyCombo) => Promise<{ ok: boolean; error?: string }>;
  engineItem?: (arg: { menu: string; label: string }) => Promise<{ ok: boolean; error?: string }>;
  menuNotch?: (rect: { x: number; y: number; w: number; h: number } | null) => Promise<unknown>;
};
const shell = (): ConcatShell =>
  (window as unknown as { electronAPI?: { concat?: ConcatShell } }).electronAPI?.concat ?? {};

export function EngineMenus() {
  const [openId, setOpenId] = useState<EngineMenuId | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [panelLeft, setPanelLeft] = useState(0);
  const wrapRef = useRef<HTMLSpanElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const open = openId !== null;
  const close = () => setOpenId(null);

  // 打开时把下拉矩形换算成引擎窗本地坐标通知主进程挖洞；关闭/卸载恢复裁剪。
  // 引擎窗顶边 = 顶栏底边 - 32 CSS（自绘标题条藏在顶栏后），故 local_y = dropTop - navBottom + 32。
  useEffect(() => {
    const api = shell();
    if (!open) {
      void api.menuNotch?.(null);
      return;
    }
    const drop = panelRef.current?.getBoundingClientRect();
    const nav = document.querySelector('.top-nav')?.getBoundingClientRect();
    if (drop && nav) {
      void api.menuNotch?.({ x: drop.x - nav.x, y: drop.y - nav.y - nav.height + 32, w: drop.width, h: drop.height + 6 });
    }
    return () => void shell().menuNotch?.(null);
  }, [open, openId, panelLeft]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) close();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('blur', close);
    };
  }, [open]);

  const run = async (menuId: EngineMenuId, item: EngineMenuItemDef) => {
    const api = shell();
    close();
    try {
      const r = item.key
        ? await api.engineKey?.(item.key)
        : await api.engineItem?.({ menu: menuId, label: item.label });
      if (r && !r.ok) {
        setFailed(item.label + '：' + (r.error ?? '执行失败'));
        window.setTimeout(() => setFailed(null), 2500);
      }
    } catch (e) {
      setFailed(item.label + '：' + String(e));
      window.setTimeout(() => setFailed(null), 2500);
    }
  };

  const openMenu = MENUS.find((m) => m.id === openId);
  useEffect(() => {
    if (!openId) return;
    const el = btnRefs.current[openId];
    if (el) setPanelLeft(el.offsetLeft);
  }, [openId]);

  return (
    <span ref={wrapRef} style={{ display: 'inline-flex', alignItems: 'center', position: 'relative', height: '100%', WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
      {MENUS.map((m) => (
        <button
          key={m.id}
          className="top-nav__engine-tab"
          ref={(el) => { btnRefs.current[m.id] = el; }}
          style={openId === m.id ? { background: 'rgba(255,255,255,0.12)', color: '#fff' } : undefined}
          onClick={(e) => {
            e.stopPropagation();
            setOpenId(openId === m.id ? null : m.id);
          }}
        >
          <span className="top-nav__tab-label">{m.label}</span>
        </button>
      ))}
      {openMenu && (
        <div ref={panelRef} className="engine-dom-menu" style={{ left: panelLeft }} onPointerDown={(e) => e.stopPropagation()}>
          {openMenu.rows.map((row, i) =>
            row === null ? (
              <div key={i} className="engine-dom-menu__sep" />
            ) : (
              <button
                key={i}
                className="engine-dom-menu__item"
                onClick={() => { void run(openMenu.id, row); }}
              >
                <span>{row.label}</span>
                {row.hint && <span className="engine-dom-menu__hint">{row.hint}</span>}
              </button>
            ),
          )}
        </div>
      )}
      {failed && !openMenu && <div className="engine-dom-menu__note">{failed}</div>}
    </span>
  );
}
