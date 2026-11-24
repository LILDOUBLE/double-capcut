import { useMemo, useState } from 'react';
import type { Timeline, Transition, TransitionType } from '@/types/timeline';
import { clipEndTime, clipEffectiveDuration } from '@/types/timeline';
import { TRANSITION_LIBRARY, TRANSITION_CATEGORIES, transitionFrameVisual } from '@/lib/editor/transition-render';
import type { TransitionCategory } from '@/lib/editor/transition-render';

/**
 * 剪映式「转场」面板：显示在左侧面板区域。
 * 焦点由父组件解析（选中角标 / 选中片段交界 / 播放头交界），面板只管展示与下发意图：
 * - onApplyType(type)：把效果应用到当前焦点交界（有转场则改类型，无则新建）
 * - 有焦点转场时额外显示：时长滑块 / 应用到全部 / 删除
 */

interface TransitionPanelProps {
  timeline: Timeline;
  /** 焦点交界上已存在的重叠转场；null=焦点是空交界（可直接新建）或无有效交界 */
  focusTransition: Transition | null;
  /** 是否有可作用的焦点交界（true 才允许新建） */
  canCreate: boolean;
  onApplyType: (type: TransitionType) => void;
  onSetDuration: (transitionId: string, seconds: number) => void;
  onApplyToAll: (transitionId: string) => void;
  onRemove: (transitionId: string) => void;
  onClose: () => void;
}

/** 效果缩略图：两帧小画格静态演示该效果在 50% 进度处的样子 */
function EffectThumb({ type }: { type: TransitionType }) {
  const frame = transitionFrameVisual(type, 0.5);
  return (
    <div className="tp__thumb">
      <div className="tp__thumb-stack">
        <div className="tp__thumb-a" style={{ opacity: frame.aOpacity }} />
        <div
          className="tp__thumb-b"
          style={{ opacity: frame.bOpacity, clipPath: frame.bClipPath, transform: frame.bExtraTransform }}
        />
        {frame.flash && (
          <div className="tp__thumb-flash" style={{ background: frame.flash.color, opacity: frame.flash.opacity }} />
        )}
      </div>
    </div>
  );
}

export function TransitionPanel({
  timeline,
  focusTransition,
  canCreate,
  onApplyType,
  onSetDuration,
  onApplyToAll,
  onRemove,
  onClose,
}: TransitionPanelProps) {
  const overlapCount = useMemo(
    () => (timeline.transitions ?? []).filter((t) => t.clipBId).length,
    [timeline.transitions],
  );

  const [durationDraft, setDurationDraft] = useState<number | null>(null);
  const [category, setCategory] = useState<TransitionCategory | null>(null);
  const displayDuration = durationDraft ?? focusTransition?.duration ?? 0.5;

  const maxDuration = useMemo(() => {
    if (!focusTransition?.clipBId) return 3;
    const a = timeline.clips.find((c) => c.id === focusTransition.clipAId);
    const b = timeline.clips.find((c) => c.id === focusTransition.clipBId);
    if (!a || !b) return 3;
    // 剪映规则：最长 = 相邻两片段中较短者显示时长的一半（上限 3s）
    const vis = Math.min(clipEffectiveDuration(a), clipEffectiveDuration(b));
    return Math.max(0.1, Math.min(vis / 2, 3));
  }, [timeline, focusTransition]);

  return (
    <div className="transition-panel">
      <div className="transition-panel__header">
        <span className="transition-panel__title">转场</span>
        <button className="transition-panel__close" onClick={onClose} title="关闭">×</button>
      </div>

      {!focusTransition && (
        <div className="transition-panel__hint">
          {canCreate
            ? '点选效果即可在选中的两个片段之间新建转场'
            : '选中同一轨道上相邻的两个片段（或点击轨道上的转场角标）'}
        </div>
      )}

      <div className="transition-panel__cats">
        <button
          type="button"
          className={`tp__cat${category === null ? ' tp__cat--active' : ''}`}
          onClick={() => setCategory(null)}
        >
          全部
        </button>
        {TRANSITION_CATEGORIES.map((c) => (
          <button
            key={c}
            type="button"
            className={`tp__cat${category === c ? ' tp__cat--active' : ''}`}
            onClick={() => setCategory(c)}
          >
            {c}
          </button>
        ))}
      </div>

      <div className="transition-panel__grid">
        {TRANSITION_LIBRARY.filter((entry) => !category || entry.category === category).map((entry) => {
          const active = focusTransition?.type === entry.type;
          return (
            <button
              key={entry.type}
              type="button"
              className={`tp__cell${active ? ' tp__cell--active' : ''}`}
              onClick={() => { setDurationDraft(null); onApplyType(entry.type); }}
              title={entry.label}
              disabled={!focusTransition && !canCreate}
            >
              <EffectThumb type={entry.type} />
              <span className="tp__label">{entry.label}</span>
            </button>
          );
        })}
      </div>

      {focusTransition && (
        <div className="transition-panel__controls">
          <div className="transition-panel__row">
            <span className="transition-panel__label">时长</span>
            <input
              type="range"
              className="transition-panel__slider"
              min={0.1}
              max={maxDuration}
              step={0.1}
              value={Math.min(displayDuration, maxDuration)}
              onChange={(e) => setDurationDraft(parseFloat(e.target.value))}
              onPointerUp={() => {
                if (durationDraft != null) {
                  onSetDuration(focusTransition.id, durationDraft);
                  setDurationDraft(null);
                }
              }}
            />
            <span className="transition-panel__value">{displayDuration.toFixed(1)}s</span>
          </div>
          <div className="transition-panel__actions">
            <button
              type="button"
              className="transition-panel__btn"
              onClick={() => onApplyToAll(focusTransition.id)}
              disabled={overlapCount <= 1}
              title="把当前转场类型和时长应用到所有相邻片段交界处"
            >
              应用到全部
            </button>
            <button
              type="button"
              className="transition-panel__btn transition-panel__btn--danger"
              onClick={() => { onRemove(focusTransition.id); }}
            >
              删除转场
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
