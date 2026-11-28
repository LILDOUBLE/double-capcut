// 剪辑页的引擎接缝（Branch by Abstraction）：
// 默认走内嵌 Concat；'legacy' 走旧自研时间轴（保留待删）。
import { useState } from 'react';

import { getEditorEngine, setEditorEngine, type EditorEngine } from '@/lib/editor-engine';

// 与 edit-tab.tsx 内部同构的跳转请求（两处都是本地声明，保持既有惯例）
interface LlmJumpRequest {
  id: string;
  type: 'asset' | 'timeline';
  time: number;
  assetId?: string;
  timelineId?: string;
}
import { EditTab } from './edit-tab';
import { ConcatHost } from '@/components/concat/concat-host';

export function EditEngineHost({ llmJumpRequest = null, projectId }: { llmJumpRequest?: LlmJumpRequest | null; projectId?: string }) {
  const [engine, setEngine] = useState<EditorEngine>(getEditorEngine());
  if (engine === 'legacy') {
    return (
      <div style={{ display: 'contents' }}>
        <EditTab llmJumpRequest={llmJumpRequest} />
        <button
          onClick={() => { setEditorEngine('concat'); setEngine('concat'); }}
          title="切回内嵌 Concat 引擎"
          style={{
            position: 'fixed', right: 14, bottom: 14, zIndex: 60,
            border: '1px solid var(--border, #2a2a2e)', borderRadius: 999,
            padding: '4px 10px', fontSize: 12, opacity: 0.75, cursor: 'pointer',
            background: 'var(--card, #18181b)', color: 'inherit',
          }}
        >
          引擎：旧剪辑 · 点此切回 Concat
        </button>
      </div>
    );
  }
  return <ConcatHost projectId={projectId} />;
}
