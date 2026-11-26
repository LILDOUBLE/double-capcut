// 内嵌 Concat 引擎的剪辑页宿主：状态面板 + 引擎操作 + 契约演示。
// 注意：真正的剪辑窗口是 Concat 原生窗口（GPU 合成器），这里是它的控制面板；
// 未来把原生窗口嵌入 Electron 客户区（Window Reparent 试验 #30）后可做到"看不见边界"。
import { useCallback, useEffect, useRef, useState } from 'react';

import type { ConcatStatus } from '@/types/concat';
import { setEditorEngine } from '@/lib/editor-engine';

const card: React.CSSProperties = {
  border: '1px solid var(--border, #2a2a2e)',
  borderRadius: 10,
  padding: '14px 16px',
  background: 'var(--card, #18181b)',
};
const btn: React.CSSProperties = {
  border: '1px solid var(--border, #2a2a2e)',
  borderRadius: 8,
  padding: '6px 12px',
  background: 'var(--background, #101013)',
  color: 'inherit',
  cursor: 'pointer',
  fontSize: 13,
};
const btnPrimary: React.CSSProperties = { ...btn, background: 'var(--accent, #0568fd)', color: '#fff', borderColor: 'transparent' };

function Row({ label, value, ok }: { label: string; value: string; ok?: boolean | null }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, padding: '4px 0', fontSize: 13 }}>
      <span style={{ opacity: 0.7 }}>{label}</span>
      <span style={{ color: ok === true ? '#4ade80' : ok === false ? '#f87171' : undefined }}>{value}</span>
    </div>
  );
}

export function ConcatHost() {
  const [status, setStatus] = useState<ConcatStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const logRef = useRef<HTMLDivElement | null>(null);

  const pushLog = useCallback((line: string) => {
    setLog((prev) => [...prev.slice(-59), `${new Date().toLocaleTimeString()} ${line}`]);
  }, []);

  const refresh = useCallback(async () => {
    const s = await window.electronAPI?.concat?.status();
    setStatus(s ?? null);
  }, []);

  useEffect(() => {
    void refresh();
    const off = window.electronAPI?.concat?.onEvent((e) => {
      pushLog(`事件 ${e.method}${e.params ? ' ' + JSON.stringify(e.params).slice(0, 80) : ''}`);
    });
    return () => off?.();
  }, [refresh, pushLog]);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [log]);

  const ensure = useCallback(async () => {
    setBusy('ensure');
    pushLog('确保引擎就绪（会自动启用简体中文 locale 与自动化服务器）…');
    const r = await window.electronAPI!.concat.ensure();
    pushLog(r.ok ? `已连接 ${r.address} · Concat ${r.concat}` : `失败：${r.error}`);
    setBusy(null);
    void refresh();
  }, [pushLog, refresh]);

  const stop = useCallback(async () => {
    setBusy('stop');
    await window.electronAPI!.concat.stop();
    pushLog('引擎已停止');
    setBusy(null);
    void refresh();
  }, [pushLog, refresh]);

  const callDemo = useCallback(async (method: string) => {
    setBusy(method);
    const r = await window.electronAPI!.concat.call(method, {});
    if (r.ok) {
      const text = JSON.stringify(r.result);
      pushLog(`${method} → ${text.length > 140 ? text.slice(0, 140) + '…' : text}`);
    } else {
      pushLog(`${method} 失败：${r.error}`);
    }
    setBusy(null);
  }, [pushLog]);

  if (!status) return null;

  return (
    <div style={{ height: '100%', overflow: 'auto', padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0, fontSize: 17 }}>剪辑引擎 · Concat</h2>
        <div style={{ display: 'flex', gap: 8 }}>
          <button style={btn} onClick={() => { setEditorEngine('legacy'); window.location.reload(); }}>切到旧编辑器</button>
          <button style={btn} onClick={() => void refresh()} disabled={busy !== null}>刷新状态</button>
        </div>
      </div>

      <div style={card}>
        <Row label="安装" ok={status.installed} value={status.installed ? status.exePath ?? '' : '未找到 concat.exe'} />
        <Row label="引擎进程" ok={status.running} value={status.running ? `运行中 (pid ${status.pids.join(', ')})` : '未运行'} />
        <Row label="自动化服务器" ok={status.connected} value={status.connected ? `已连接 ${status.automation?.address ?? ''}` : status.automation ? `待连接 ${status.automation.address}` : '未就绪（automation.json 缺失）'} />
        <Row label="版本" value={status.version ? `Concat ${status.version} · API ${status.apiVersion ?? '?'}` : '—'} />
        <Row label="界面语言" value="简体中文（zh-Hans，1102/1102 键全量，随官方升级零补丁）" ok={status.connected} />
        <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button style={btnPrimary} onClick={() => void ensure()} disabled={busy !== null}>
            {busy === 'ensure' ? '连接中…' : '启动 / 连接引擎'}
          </button>
          <button style={btn} onClick={() => void stop()} disabled={busy !== null}>停止引擎</button>
          <button style={btn} onClick={() => void callDemo('project.list')} disabled={busy !== null || !status.connected}>
            {busy === 'project.list' ? '调用中…' : '测试调用 project.list'}
          </button>
          <button style={btn} onClick={() => void callDemo('catalogue.list')} disabled={busy !== null || !status.connected}>
            {busy === 'catalogue.list' ? '调用中…' : '测试调用 catalogue.list'}
          </button>
        </div>
      </div>

      <div style={{ ...card, flex: 1, minHeight: 160 }}>
        <div style={{ fontSize: 13, opacity: 0.7, marginBottom: 8 }}>调用与事件日志</div>
        <div ref={logRef} style={{ fontFamily: 'ui-monospace, Consolas, monospace', fontSize: 12, lineHeight: 1.7, maxHeight: '40vh', overflow: 'auto' }}>
          {log.length === 0 ? <div style={{ opacity: 0.5 }}>（空）点击「启动 / 连接引擎」开始。</div> : log.map((line, i) => <div key={i}>{line}</div>)}
        </div>
      </div>
    </div>
  );
}
