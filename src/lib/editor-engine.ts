// 剪辑引擎开关（Branch by Abstraction）：
// 'concat' = 内嵌 Concat 引擎（官方 JSON-RPC 防腐层），'legacy' = 旧自研时间轴。
// 旧引擎保留在代码库中，等 Concat 路线稳定验收后再整体移除。
const KEY = 'dcfg.editorEngine';
export type EditorEngine = 'concat' | 'legacy';

export function getEditorEngine(): EditorEngine {
  try {
    return localStorage.getItem(KEY) === 'legacy' ? 'legacy' : 'concat';
  } catch {
    return 'concat';
  }
}

export function setEditorEngine(engine: EditorEngine): void {
  try { localStorage.setItem(KEY, engine); } catch { /* 隐私模式等 */ }
}
