import { useState, useCallback } from 'react';
import type { EditorLayout } from '@/types/timeline';
import { DEFAULT_EDITOR_LAYOUT, EDITOR_LAYOUT_LIMITS } from '@/types/timeline';

const STORAGE_KEY = 'cinegen_editor_layout';

function loadLayout(): EditorLayout {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      let saved = JSON.parse(raw) as EditorLayout & { __layoutVersion?: number };
      // v2：布局默认比例对齐剪映，旧存档的比例/宽度值一次性作废（用户之后的拖动保留）
      const { __layoutVersion, ...rest } = saved as EditorLayout & { __layoutVersion?: number };
      if (__layoutVersion !== 2) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const s = rest as Record<string, unknown>;
        delete s.leftPanelWidth;
        delete s.rightPanelWidth;
        delete s.viewerTimelineSplit;
        delete s.sourceTimelineSplit;
      }
      saved = { ...rest } as EditorLayout;
      return { ...DEFAULT_EDITOR_LAYOUT, ...saved, leftPanelMode: 'compact', ...(window.matchMedia?.('(max-width: 767px)').matches ? { sourceViewerVisible: false } : {}) };
    }
  } catch {}
  return DEFAULT_EDITOR_LAYOUT;
}

function saveLayout(layout: EditorLayout): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...layout, __layoutVersion: 2 }));
  } catch {}
}

export function useEditorLayout() {
  const [layout, setLayoutState] = useState<EditorLayout>(loadLayout);

  const setLayout = useCallback((updates: Partial<EditorLayout>) => {
    setLayoutState((prev) => {
      const next = { ...prev, ...updates };
      const [lw, hw] = EDITOR_LAYOUT_LIMITS.leftPanelWidth;
      const [rw, hw2] = EDITOR_LAYOUT_LIMITS.rightPanelWidth;
      next.leftPanelWidth = Math.max(lw, Math.min(hw, next.leftPanelWidth));
      next.rightPanelWidth = Math.max(rw, Math.min(hw2, next.rightPanelWidth));
      const [vs0, vs1] = EDITOR_LAYOUT_LIMITS.viewerTimelineSplit;
      const [ss0, ss1] = EDITOR_LAYOUT_LIMITS.sourceTimelineSplit;
      next.viewerTimelineSplit = Math.max(vs0, Math.min(vs1, next.viewerTimelineSplit));
      next.sourceTimelineSplit = Math.max(ss0, Math.min(ss1, next.sourceTimelineSplit));
      saveLayout(next);
      return next;
    });
  }, []);

  return { layout, setLayout };
}
