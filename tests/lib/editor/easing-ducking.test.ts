import { describe, it, expect } from 'vitest';
import { EASING_PRESETS, easingFn } from '@/lib/editor/easing';
import { interpolateProperty, setKeyframeEasing } from '@/lib/editor/timeline-operations';
import type { Timeline, Clip } from '@/types/timeline';

function makeClip(keyframes: Clip['keyframes']): Clip {
  return {
    id: 'c1',
    trackId: 't1',
    assetId: 'a1',
    startTime: 0,
    duration: 10,
    sourceOffset: 0,
    sourceDuration: 10,
    speed: 1,
    opacity: 1,
    volume: 1,
    fadeIn: 0,
    fadeOut: 0,
    keyframes,
  } as Clip;
}

function makeTimeline(keyframes: Clip['keyframes']): Timeline {
  return {
    id: 'tl1',
    name: 'tl',
    duration: 10,
    tracks: [{ id: 't1', kind: 'video', clips: ['c1'], muted: false, solo: false, locked: false } as never],
    clips: [makeClip(keyframes)],
    transitions: [],
  } as Timeline;
}

describe('缓动曲线库', () => {
  it('所有曲线在端点处收敛到 0/1', () => {
    for (const p of EASING_PRESETS) {
      expect(p.fn(0)).toBeCloseTo(0, 5);
      expect(p.fn(1)).toBeCloseTo(1, 5);
    }
  });

  it('未知 id 回退线性', () => {
    expect(easingFn('不存在')(0.3)).toBeCloseTo(0.3, 6);
    expect(easingFn(undefined)(0.3)).toBeCloseTo(0.3, 6);
  });

  it('缓入曲线在前半段比线性慢', () => {
    const quadIn = EASING_PRESETS.find((p) => p.id === 'quadIn')!;
    expect(quadIn.fn(0.5)).toBeLessThan(0.5);
  });

  it('缓出曲线在前半段比线性快', () => {
    const quadOut = EASING_PRESETS.find((p) => p.id === 'quadOut')!;
    expect(quadOut.fn(0.5)).toBeGreaterThan(0.5);
  });
});

describe('关键帧缓动插值', () => {
  const kfs = [
    { time: 0, value: 0, property: 'opacity' },
    { time: 2, value: 100, property: 'opacity', easing: 'quadIn' },
  ];

  it('easing 段：中点值 ≠ 线性中点', () => {
    const linear = interpolateProperty(makeClip(kfs), 'opacity', 1);
    // quadIn(0.5)=0.25 → 0 + 0.25*100 = 25（线性会是 50）
    expect(linear).toBeCloseTo(25, 1);
  });

  it('无 easing 保持线性（旧数据兼容）', () => {
    const plain = [
      { time: 0, value: 0, property: 'opacity' },
      { time: 2, value: 100, property: 'opacity' },
    ];
    expect(interpolateProperty(makeClip(plain), 'opacity', 1)).toBeCloseTo(50, 6);
  });

  it('首关键帧之前取首值（无段）', () => {
    const kfs2 = [
      { time: 1, value: 20, property: 'opacity' },
      { time: 3, value: 40, property: 'opacity', easing: 'cubicOut' },
    ];
    expect(interpolateProperty(makeClip(kfs2), 'opacity', 0.5)).toBeCloseTo(20, 6);
  });

  it('段终点精确命中目标值', () => {
    expect(interpolateProperty(makeClip(kfs), 'opacity', 2)).toBeCloseTo(100, 6);
  });
});

describe('setKeyframeEasing', () => {
  it('写入与清空缓动', () => {
    let tl = makeTimeline([
      { time: 0, value: 0, property: 'opacity' },
      { time: 2, value: 100, property: 'opacity' },
    ]);
    tl = setKeyframeEasing(tl, 'c1', 1, 'bounceOut');
    expect(tl.clips[0].keyframes[1].easing).toBe('bounceOut');
    tl = setKeyframeEasing(tl, 'c1', 1, null);
    expect(tl.clips[0].keyframes[1].easing).toBeUndefined();
  });

  it('不存在的片段原样返回', () => {
    const tl = makeTimeline([{ time: 0, value: 1, property: 'opacity' }]);
    expect(setKeyframeEasing(tl, '不存在', 0, 'sineIn').clips).toEqual(tl.clips);
  });
});
