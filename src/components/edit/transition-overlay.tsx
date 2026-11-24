import { useCallback } from 'react';
import type { Transition, Clip } from '@/types/timeline';
import { clipEndTime } from '@/types/timeline';
import { TRANSITION_LABELS } from '@/lib/editor/transition-render';

interface TransitionOverlayProps {
  transition: Transition;
  clipA: Clip;
  clipB?: Clip;
  pxPerSecond: number;
  selected?: boolean;
  onSelect?: (transitionId: string) => void;
  onRemove: (transitionId: string) => void;
}

export function TransitionOverlay({
  transition,
  clipA,
  clipB,
  pxPerSecond,
  selected,
  onSelect,
  onRemove,
}: TransitionOverlayProps) {
  const width = transition.duration * pxPerSecond;

  let left: number;
  if (transition.clipBId) {
    // 剪映真模型：转场块骑在交界 J 上居中 [J-dur/2, J+dur/2]；
    // 旧涟漪存档（A 尾越过 B 起点）则覆盖实际重叠区 [B.start, A.end]。
    const junction = clipB ? (clipEndTime(clipA) + clipB.startTime) / 2 : clipA.startTime;
    const overlapping = clipB && clipEndTime(clipA) - clipB.startTime > 0.001;
    left = overlapping
      ? clipB!.startTime * pxPerSecond
      : (junction - transition.duration / 2) * pxPerSecond;
  } else if (transition.type === 'fadeFromBlack') {
    left = clipA.startTime * pxPerSecond;
  } else {
    left = (clipEndTime(clipA) - transition.duration) * pxPerSecond;
  }

  const handleRemove = useCallback(
    (e: React.PointerEvent) => {
      e.stopPropagation();
      onRemove(transition.id);
    },
    [transition.id, onRemove],
  );

  const handleClick = useCallback(
    (e: React.PointerEvent) => {
      e.stopPropagation();
      onSelect?.(transition.id);
    },
    [transition.id, onSelect],
  );

  const label = TRANSITION_LABELS[transition.type] ?? '转场';

  return (
    <div
      className={`transition-overlay transition-overlay--${transition.type}${selected ? ' transition-overlay--selected' : ''}`}
      style={{ left, width: Math.max(8, width) }}
      onPointerDown={handleClick}
      title={`${label} 转场（点击编辑）`}
    >
      <span className="transition-overlay__icon">⇄</span>
      <span className="transition-overlay__label">{label}</span>
      <button
        type="button"
        className="transition-overlay__remove"
        onPointerDown={handleRemove}
        title="移除转场"
      >
        &times;
      </button>
    </div>
  );
}
