// 内嵌 Concat 引擎的剪辑页宿主：Concat 原生窗口直接挂进本页矩形，
// 顶部 30px 控制条是 DOM（在 Concat 矩形之外，不会被 GPU 表面盖住）。
// 离开本页/切引擎/退出应用时 detach，Concat 还原为独立窗口。
import { useCallback, useEffect, useRef, useState } from 'react';

import { setEditorEngine } from '@/lib/editor-engine';

type Phase = 'starting' | 'embedded' | 'detached' | 'error';

const overlayCard: React.CSSProperties = {
  border: '1px solid var(--border, #2a2a2e)',
  borderRadius: 12,
  padding: '18px 22px',
  background: 'var(--card, #18181b)',
  boxShadow: '0 12px 40px rgba(0,0,0,0.45)',
  maxWidth: 420,
};
const pillBtn: React.CSSProperties = {
  border: '1px solid var(--border, #2a2a2e)',
  borderRadius: 6,
  padding: '2px 8px',
  background: 'transparent',
  color: 'inherit',
  cursor: 'pointer',
  fontSize: 12,
};

// 引擎自带标题条（文件/编辑/视图 · 导出 · —□✕，约 52 CSS px 高）画在它自己窗口顶部，
// 无法从外部去除。内嵌区上移到紧贴应用栏底边，由引擎标题条占据原状态条位置；
// 我们的状态条（重连/弹出/旧编辑器）挪到底部 —— 剪辑区只剩一条顶栏。
const STRIP_H = 30;
const BAR_H_CSS = 32;

export function ConcatHost({ projectId }: { projectId?: string }) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const phaseRef = useRef<Phase>('starting');
  const [phase, setPhaseState] = useState<Phase>('starting');
  const setPhase = useCallback((p: Phase) => { phaseRef.current = p; setPhaseState(p); }, []);
  const [message, setMessage] = useState('正在启动剪辑引擎…');
  const [version, setVersion] = useState<string | null>(null);

  const getRect = useCallback(() => {
    // 内嵌矩形 = 宿主区去掉底部状态条；引擎自带标题条恰好占据应用栏下方的顶栏位置。
    const el = hostRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const strip = phaseRef.current === 'embedded' ? STRIP_H : 0;
    // 上探一个引擎自带标题条的高度（32 CSS px）：该条被主进程 SetWindowRgn 裁掉，
    // 藏在应用栏后面，于是引擎内容正好贴住应用栏底边。
    // menuInset（把引擎窗右移让自绘下拉对齐顶栏按钮）已撤：代价是左侧整条空白带+漏出底层页面，
    // 得不偿失。下拉固定开在引擎左缘（约 logo 下方），这是 Slint 锚点，第三方引擎不可改。
    const out: { x: number; y: number; width: number; height: number; menuInset?: number } =
      { x: r.x, y: r.y - BAR_H_CSS, width: r.width, height: r.height - strip + BAR_H_CSS };
    return out;
  }, []);

  const start = useCallback(async () => {
    setPhase('starting');
    setMessage('正在启动剪辑引擎…');
    const api = window.electronAPI?.concat;
    if (!api) { setPhase('error'); setMessage('electronAPI.concat 缺失（preload 未注入？）'); return; }
    const en = await api.ensure();
    if (!en.ok) { setPhase('error'); setMessage(en.error ?? '引擎启动失败'); return; }
    setVersion(en.concat ?? null);
    setMessage('正在把剪辑窗口嵌入…');
    for (let i = 0; i < 20; i++) {
      const rect = getRect();
      if (rect && rect.width > 60 && rect.height > 60) {
        const vp = { width: window.innerWidth, height: window.innerHeight };
        const r = await api.embed(rect, vp);
        if (r.ok) { setPhase('embedded'); return; }
      }
      await new Promise((res) => setTimeout(res, 1000));
    }
    setPhase('error');
    setMessage('Concat 窗口一直没出现（引擎设置里是否开着自动化服务器？）');
  }, [getRect]);

  useEffect(() => {
    void start();
    // 切出剪辑页：只隐藏引擎窗口（不 detach），否则游离的引擎窗口会盖住其它页面。
    // reload/关闭时 React cleanup 不会跑（用户见过：引擎浮在空白页上盖住全屏幕），pagehide 兜底。
    const onHide = () => { void window.electronAPI?.concat?.hide?.(); };
    window.addEventListener('pagehide', onHide);
    return () => {
      window.removeEventListener('pagehide', onHide);
      onHide();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 内嵌成功后：把 DoubleFilm 项目映射到专属 Concat 项目（共存不串台）。
  const [projNote, setProjNote] = useState<string | null>(null);
  useEffect(() => {
    if (phase !== 'embedded' || !projectId) return;
    let cancelled = false;
    void (async () => {
      const r = await (window.electronAPI?.concat as unknown as { ensureProject?: (i: { projectId: string }) => Promise<{ ok: boolean; path?: string; name?: string; action?: string; error?: string }> } | undefined)?.ensureProject?.({ projectId });
      if (cancelled || !r) return;
      if (!r.ok) { setProjNote(`项目映射失败：${r.error ?? ''}`); return; }
      setProjNote(`${r.action === 'created' ? '已新建' : '已准备'} ${r.name ?? r.path ?? ''}，正在编辑器中打开…`);
      const ui = (window.electronAPI?.concat as unknown as { ui?: (op: string, arg?: unknown) => Promise<{ ok: boolean; result?: { ok?: boolean; reason?: string; how?: string }; error?: string }> } | undefined)?.ui;
      if (!ui) return;
      const g = await ui('open', { name: r.name });
      if (cancelled) return;
      const gr = g?.result;
      setProjNote(g?.ok && gr?.ok ? `编辑器：${r.name ?? ''}` : `编辑器打开失败：${gr?.reason ?? g?.error ?? '未知错误'}`);
    })();
    return () => { cancelled = true; };
  }, [phase, projectId]);

  useEffect(() => {
    if (phase !== 'embedded') return;
    let raf = 0;
    const push = () => {
      const rect = getRect();
      if (rect) void window.electronAPI?.concat?.setBounds(rect, { width: window.innerWidth, height: window.innerHeight });
    };
    const throttled = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(push);
    };
    const ro = new ResizeObserver(throttled);
    if (boxRef.current) ro.observe(boxRef.current);
    window.addEventListener('resize', throttled);
    push();
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener('resize', throttled);
    };
  }, [phase, getRect]);

  return (
    <div ref={hostRef} style={{ position: 'relative', display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden', background: 'var(--background, #0b0b0d)' }}>
      <div ref={boxRef} style={{ flex: 1, position: 'relative', minHeight: 0 }} />
      {phase === 'embedded' && (
        <div style={{ flex: `0 0 ${STRIP_H}px`, display: 'flex', gap: 10, alignItems: 'center', padding: '0 12px', fontSize: 12, borderTop: '1px solid var(--border, #2a2a2e)', background: 'var(--card, #131316)', position: 'relative', zIndex: 5 }}>
          <span style={{ width: 7, height: 7, borderRadius: 999, background: '#4ade80', display: 'inline-block' }} />
          <span>剪辑引擎{version ? ` ${version}` : ''} · 已内嵌</span>
          {projNote && <span style={{ opacity: 0.6, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 360 }} title={projNote}>{projNote}</span>}
          <span style={{ flex: 1 }} />
          <button style={pillBtn} onClick={() => void start()}>重连</button>
          <button style={pillBtn} onClick={() => { void window.electronAPI?.concat?.detach(); setPhase('detached'); setMessage('可用「重新嵌入」再收回来。'); }}>弹出为独立窗口</button>
          <button style={pillBtn} onClick={() => { void window.electronAPI?.concat?.detach(); setEditorEngine('legacy'); window.location.reload(); }}>旧编辑器</button>
        </div>
      )}
      {phase !== 'embedded' && (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 10 }}>
          <div style={overlayCard}>
            <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 6 }}>
              {phase === 'error' ? '剪辑引擎未就绪' : phase === 'detached' ? '剪辑窗口已弹出' : '正在启动剪辑引擎…'}
            </div>
            <div style={{ fontSize: 13, opacity: 0.75, marginBottom: 12 }}>{message}</div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button style={pillBtn} onClick={() => void start()}>{phase === 'detached' ? '重新嵌入' : '重试'}</button>
              <button style={pillBtn} onClick={() => { setEditorEngine('legacy'); window.location.reload(); }}>切到旧编辑器</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
